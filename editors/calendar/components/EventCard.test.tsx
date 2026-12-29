/** Who is on the list of an event, with the guests who answered. */
import { renderToString } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { CalendarEvent, GuestAnswer } from "../lib/api.js";
import { entriesBetween } from "../lib/schedule.js";
import { EventCard } from "./EventCard.js";

const answers = vi.hoisted((): GuestAnswer[] => []);
vi.mock("../lib/use-guest-answers.js", () => ({
  useGuestAnswers: (_api: unknown, roomId: string | null) => ({
    answers: roomId ? answers : [],
    remove: async () => undefined,
  }),
}));

const attendee = (id: string, name: string, response: "YES" | null) => ({
  ...{ id, name, email: null, response },
});
const event: CalendarEvent = {
  ...{ id: "evt-1", title: "Planning", description: null, location: null },
  ...{ startAt: "2027-03-08T14:00:00.000Z", endAt: "2027-03-08T15:00:00.000Z" },
  ...{ allDay: false, timezone: "UTC", status: "PLANNED", createdBy: "ada" },
  ...{ conference: "ROOM", conferenceUrl: null, roomId: "r", color: null },
  ...{ reminders: [], recurrence: null, recurrenceUntil: null, updatedAt: "" },
  attendees: [
    attendee("ada", "Ada", "YES"),
    attendee("mel", "Mel", "YES"),
    attendee("mailto:anna@a.example", "anna@a.example", null),
  ],
};
const card = (more: Partial<CalendarEvent> = {}, canEdit = false) => {
  const nothing = () => undefined;
  const [entry] = entriesBetween(
    [{ ...event, ...more }],
    ...([new Date("2027-03-01"), new Date("2027-04-01")] as const),
  );
  const html = renderToString(
    <EventCard
      entry={entry}
      anchor={{} as DOMRect}
      snapshot={{ members: [] } as never}
      me="ada"
      canEdit={canEdit}
      canAnswer
      guestApi={null}
      answersApi={null}
      meetingLink={() => "https://connect.example/"}
      eventLink={() => ""}
      onJoin={nothing}
      onEdit={nothing}
      onRemove={async () => true}
      onAnswer={nothing}
      onCopy={nothing}
      notify={nothing}
      onClose={nothing}
    />,
  );
  const text = html.replaceAll("<!-- -->", "").replace(/<[^>]*>/g, " ");
  return { html, text: text.replace(/\s+/g, " ") };
};
const guest = (more: Partial<GuestAnswer>): GuestAnswer => ({
  ...{ id: "a_1", name: "Anna", answer: "YES" },
  ...{ sameName: false, isOld: false, ...more },
});

const said = (...all: GuestAnswer[]) =>
  answers.splice(0, answers.length, ...all);

it("lists guests with their mark and counts their answers", () => {
  said(guest({}));
  const { text } = card();
  // The guest who was invited by email may be the same, but nobody knows.
  expect(text).toContain("4 guests 3 yes, 1 waiting ");
  expect(text).toContain("anna@a.example No answer yet");
  expect(text).toContain("Anna Guest Coming");
  expect(text).not.toMatch(/old time|this name too/);
});

it("says maybe and no, an old time, and a name like that of a member", () => {
  said(
    guest({ answer: "MAYBE", isOld: true }),
    guest({ id: "a_2", name: "Ada", answer: "NO", sameName: true }),
  );
  const { text } = card();
  expect(text).toContain("5 guests 2 yes, 1 no, 1 maybe, 1 waiting ");
  expect(text).toContain("Anna Guest Answered for the old time Maybe");
  expect(text).toContain(
    "Ada Guest A member has this name too. Check who it is. Not coming",
  );
});

it("lets only whoever may edit the event remove an answer", () => {
  said(guest({}));
  expect(card().html).not.toContain("Remove the answer");
  expect(card({}, true).html).toContain("Remove the answer of Anna");
});

it("has the members and no more for an event without a call", () => {
  said(guest({}));
  const { text } = card({ conference: "NONE", roomId: "r" });
  expect(text).toContain("3 guests 2 yes, 1 waiting ");
});
