/** What a guest reads before the meeting, and which buttons there are. */
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CalendarList } from "./AddToCalendar.js";
import { Invitation } from "./Invitation.js";
import type { Card, Mine } from "./lib/guest-api.js";
import { entryOf } from "./lib/own-calendar.js";
import type { VisitState } from "./lib/visit.js";

const card: Card = {
  ...{ title: "Planning", allDay: false },
  startsAt: "2027-03-08T14:00:00.000Z",
  endsAt: "2027-03-08T15:00:00.000Z",
};
const mine = (answer: Mine["answer"], isOld = false): Mine => ({
  ...{ name: "Anna", answer, isOld },
});
const URL = "https://sb.example/call#id.seal";
const read = (html: string) => ({
  html,
  text: html
    .replaceAll("<!-- -->", "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " "),
});
/** What the button opens. */
const list = (repeats: boolean) =>
  read(
    renderToString(
      <CalendarList
        entry={entryOf(card, URL)!}
        repeats={repeats}
        onDone={() => undefined}
      />,
    ),
  );
const page = (
  state: Partial<VisitState> = {},
  more: Partial<Card> = {},
  name = "",
) => {
  const html = renderToString(
    <Invitation
      visit={{ answer: async () => true }}
      state={{ mine: null, asking: false, problem: null, ...state }}
      card={{ ...card, ...more }}
      url={URL}
      name={name}
      setName={() => undefined}
    />,
  );
  return read(html);
};
const APPS = [
  "Google Calendar",
  "Outlook",
  "Microsoft 365",
  "Apple and others",
];

describe("an invitation", () => {
  it("shows the meeting, and asks for a name and an answer", () => {
    const { html, text } = page({}, {}, "Anna");
    expect(text).toMatch(/Invitation to a video call Planning .+ your time/);
    expect(text).toMatch(/Your name.* Are you coming\? Yes Maybe No /);
    expect(html).toMatch(/<input[^>]*value="Anna"/);
    expect(text).toMatch(/Open this same link .+ You can ask to join from /);
    expect(text).toContain("deleted 7 days after the meeting.");
    expect(html).not.toMatch(/<video|<audio|camera|microphone/i);
  });

  it("has no hour for an all-day meeting", () => {
    const { text } = page(
      {},
      {
        ...{ allDay: true, startsAt: "2027-03-08T00:00:00.000Z" },
        endsAt: "2027-03-09T00:00:00.000Z",
      },
    );
    expect(text).toContain("Open this same link");
    expect(text).not.toMatch(/ask to join|your time|\d:\d\d/);
  });

  it("has one button for all calendars, closed at first", () => {
    const { html, text } = page();
    expect(html.match(/aria-expanded="false"/g)).toHaveLength(1);
    expect(text).toContain("Add to calendar");
    for (const app of APPS) expect(text).not.toContain(app);
  });

  it("offers four calendars there, and loads nothing from them", () => {
    const { html, text } = list(false);
    for (const app of APPS) expect(text).toContain(app);
    const links = html.match(/<a [^>]*>/g) ?? [];
    expect(links).toHaveLength(3);
    for (const link of links)
      expect(link).toMatch(/target="_blank" rel="noopener noreferrer"/);
    expect(html).not.toMatch(/<(img|script|link|iframe)|src=/);
    expect(text).not.toContain("only the next date");
    expect(list(true).text.match(/Adds only the next date/g)).toHaveLength(2);
  });

  it("says the answer, which can be changed", () => {
    const { text } = page({ mine: mine("YES") });
    expect(text).toContain("You&#x27;re coming, Anna");
    expect(text).toContain("Change my answer");
    expect(text).not.toContain("Are you coming?");
    expect(text).toContain("Add to calendar");
    expect(page({ mine: mine("MAYBE") }).text).toContain("You said maybe");
  });

  it("has nothing for a calendar after a no", () => {
    const { text } = page({ mine: mine("NO") });
    expect(text).toContain("You said no");
    expect(text).toContain("Change my answer");
    expect(text).not.toContain("Add to calendar");
  });

  it("asks again after a new time, and offers the calendars for it", () => {
    const { text } = page({ mine: mine("YES", true) }, {}, "Anna");
    expect(text).toContain("The time has changed. Are you still coming?");
    expect(text).toContain(" Yes Maybe No ");
    expect(text).toContain("Add the new time to calendar");
    expect(text).toContain("The old entry stays there until you delete it.");
  });

  it("says that the answer is for all dates of a repetition", () => {
    const { text } = page(
      {},
      { repeats: { every: "WEEKLY", until: null, timezone: "UTC" } },
    );
    expect(text).toContain("Every week. Your answer is for all dates.");
  });

  it("says what went wrong", () => {
    const { text } = page({ problem: "TOO_MANY" }, {}, "Anna");
    expect(text).toContain("This invitation has too many answers.");
  });
});
