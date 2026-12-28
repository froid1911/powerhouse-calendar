import { expect, it } from "vitest";
import type { CalendarEvent } from "./api.js";
import { mailtoLink } from "./invite.js";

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
