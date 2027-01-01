import { expect, it } from "vitest";
import type { CalendarEvent } from "./api.js";
import { isPast, isWithinADay, mailtoLink } from "./invite.js";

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
    `Join the video call: ${guest}\r\nYou need no account.`,
  );
  expect(body("LINK", "https://meet.example/a")).not.toContain("account");
});

it("writes any signs, with the line breaks that mail programs want", () => {
  const event = {
    ...eventWith("lin@a.example"),
    title: `${"a".repeat(159)}${"🚀"[0]}`,
    location: "Café #3 & bar? 100 %",
    description: "One\nTwo\r\nThree",
  };
  const mail = mailtoLink(event, "https://sb.example/call#id.seal");
  const body = new URL(mail).searchParams.get("body") ?? "";
  expect(body).toContain("Café #3 & bar? 100 %");
  expect(body).toContain("call#id.seal");
  expect(body).toMatch(/One\r\nTwo\r\nThree$/);
  expect(body.replaceAll("\r\n", "")).not.toMatch(/[\r\n]/);
});

it("stays short enough for Windows, and keeps the link", () => {
  const event = eventWith("lin@a.example", "bo@b.example");
  const description = "ä🚀 and more\r\n".repeat(400);
  const link = "https://sb.example/api/x/call#id.seal";
  const mail = mailtoLink({ ...event, description }, link);
  expect(mail.length).toBeLessThanOrEqual(2000);
  expect(mail.length).toBeGreaterThan(1900);
  const body = new URL(mail).searchParams.get("body") ?? "";
  expect(body).toContain(link);
  expect(body).toContain("ä🚀 and more\r\nä🚀 and more");
  expect(body.endsWith("…")).toBe(true);
  // Nothing of a text that has no room at all.
  const full = { ...event, title: "ü".repeat(400), description: "Notes" };
  expect(new URL(mailtoLink(full, link)).searchParams.get("body")).toMatch(
    /seal$/,
  );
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

it("knows whether a guest link that is made now still works then", () => {
  const now = Date.parse("2027-01-12T10:00:00.000Z");
  const entry = (start: string, end: string) => ({
    start: new Date(start),
    end: new Date(end),
  });
  const within = (start: string, end: string) =>
    isWithinADay(entry(start, end), now);
  expect(within("2027-01-12T15:00Z", "2027-01-12T16:00Z")).toBe(true);
  expect(within("2027-01-13T09:00Z", "2027-01-13T10:00Z")).toBe(true);
  expect(within("2027-01-13T09:30Z", "2027-01-13T10:30Z")).toBe(false);
  // It goes on for longer than a day, and has begun.
  expect(within("2027-01-12T00:00Z", "2027-01-14T00:00Z")).toBe(true);
});
