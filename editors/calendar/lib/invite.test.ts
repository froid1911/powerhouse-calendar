import { expect, it } from "vitest";
import type { CalendarEvent } from "./api.js";
import { isPast, mailtoLink } from "./invite.js";

const eventWith = (...emails: string[]): CalendarEvent => ({
  ...{ id: "evt-1", title: "Planning", description: null, location: null },
  ...{ startAt: "2027-01-02T10:00:00.000Z", endAt: "2027-01-02T11:00:00.000Z" },
  ...{ allDay: false, timezone: "UTC", status: "PLANNED", createdBy: "ada" },
  ...{ conference: "NONE", conferenceUrl: null, roomId: null, color: null },
  ...{ reminders: [], recurrence: null, recurrenceUntil: null, updatedAt: "" },
  attendees: [
    { id: "ada", name: "Ada", email: "ada@team.example", response: null },
    ...emails.map((email) => ({
      ...{ id: `mailto:${email}`, name: email, email, response: null },
    })),
  ],
});

it("writes to one guest directly", () => {
  const mail = new URL(mailtoLink(eventWith("lin@a.example"), null));
  expect(decodeURIComponent(mail.pathname)).toBe("lin@a.example");
  expect(mail.searchParams.has("bcc")).toBe(false);
});

it("hides several guests from each other, and never names a member", () => {
  const link = mailtoLink(eventWith("lin@a.example", "bo@b.example"), null);
  const mail = new URL(link);
  expect(mail.pathname).toBe("");
  expect(mail.searchParams.get("bcc")).toBe("lin@a.example,bo@b.example");
  expect(mail.searchParams.get("subject")).toBe("Invitation: Planning");
  expect(decodeURIComponent(link)).not.toContain("team.example");
});

it("tells a guest that the link needs no account, but not for a call elsewhere", () => {
  const body = (conference: CalendarEvent["conference"], link: string) =>
    new URL(
      mailtoLink({ ...eventWith("lin@a.example"), conference }, link),
    ).searchParams.get("body");
  const guest = "https://sb.example/api/x/call#id.seal";
  expect(body("ROOM", guest)).toContain(
    `Join the video call: ${guest}\nYou need no account.`,
  );
  expect(body("LINK", "https://meet.example/a")).not.toContain("account");
});

it("knows when no date is left to join", () => {
  const event = eventWith();
  const at = (iso: string, more: Partial<CalendarEvent> = {}) =>
    isPast({ ...event, ...more }, Date.parse(iso));
  expect(at("2027-01-02T12:59:00Z")).toBe(false);
  expect(at("2027-01-02T13:01:00Z")).toBe(true);
  expect(at("2030-01-02T13:01:00Z", { recurrence: "WEEKLY" })).toBe(false);
  const until = { recurrenceUntil: "2027-02-01T00:00:00.000Z" };
  expect(at("2027-03-02T13:01:00Z", { recurrence: "WEEKLY", ...until })).toBe(
    true,
  );
  const days = { allDay: true, endAt: "2027-01-03T00:00:00.000Z" };
  expect(at("2027-01-03T10:00:00Z", days)).toBe(false);
  expect(at("2027-01-04T01:00:00Z", days)).toBe(true);
});
