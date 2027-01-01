/** What people see of their private calendar. */
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { CalendarEvent, CalendarSnapshot } from "../../lib/api.js";
import { formOf, type EventForm } from "../../lib/event-form.js";
import type { CalendarOption } from "../../lib/private/calendars.js";
import type { Mine } from "../../lib/private/use-private-calendar.js";
import { entriesBetween } from "../../lib/schedule.js";
import type { Plan, Planning } from "../../lib/use-plan.js";
import { Agenda } from "../Agenda.js";
import { EventCard } from "../EventCard.js";
import { EventFields } from "../EventFields.js";
import { MonthGrid } from "../MonthGrid.js";
import { PlanCard } from "../PlanCard.js";
import { TimeGrid } from "../TimeGrid.js";
import { broughtIn } from "./BringInCopy.js";
import { Calendars } from "./Calendars.js";
import { PrivateNotice } from "./PrivateNotice.js";
import { PrivateSection } from "./PrivateSection.js";

const nothing = () => undefined;
const day = new Date(2027, 2, 8);
const start = new Date(2027, 2, 8, 9);
const end = new Date(2027, 2, 8, 10);
const event: CalendarEvent = {
  ...{ id: "secret-id", title: "Dentist", description: null, location: null },
  ...{ startAt: start.toISOString(), endAt: end.toISOString() },
  ...{ allDay: false, timezone: "UTC", status: "PLANNED", createdBy: "ada" },
  ...{ conference: "LINK", conferenceUrl: "https://meet.example/abc" },
  ...{ roomId: null, color: null, reminders: [], recurrence: null },
  ...{ recurrenceUntil: null, updatedAt: "", isPrivate: true },
  attendees: [{ id: "ada", name: "Ada", email: null, response: "YES" }],
};
const shared: CalendarEvent = { ...event, isPrivate: undefined };
const snapshotOf = (...events: CalendarEvent[]) =>
  ({
    ...{ events, members: [], availability: [], defaultDurationMinutes: 30 },
  }) as unknown as CalendarSnapshot;
const BOTH: CalendarOption[] = [
  { value: "shared", label: "Team" },
  { value: "private", label: "Private" },
];

const draw = (node: ReactNode) => {
  const html = renderToString(node).replaceAll("<!-- -->", "");
  const text = html.replace(/<[^>]*>/g, " ").replaceAll("&#x27;", "'");
  return { html, text: text.replace(/\s+/g, " ") };
};

it("marks a private event in every view, and a shared one in none", () => {
  const views = (it: CalendarEvent) => {
    const all = { snapshot: snapshotOf(it), me: "ada", onOpen: nothing };
    const grid = { plan: null, onSelectDay: nothing };
    return [
      <TimeGrid
        key="week"
        {...{ ...all, ...grid, days: [day], canCreate: true }}
        canEdit={() => true}
        onCreate={nothing}
        onMark={nothing}
        onOpenPlan={nothing}
        onMove={nothing}
      />,
      <MonthGrid
        key="month"
        {...{ ...all, ...grid, date: day, onPick: nothing }}
      />,
      <MonthGrid
        key="phone"
        {...{ ...all, ...grid, date: day, onPick: nothing, isSmall: true }}
      />,
      <Agenda key="agenda" {...{ ...all, date: day, onJoin: nothing }} />,
    ].map((view) => draw(view));
  };
  for (const { html, text } of views(event)) {
    expect(text).toContain("Private: Dentist");
    expect(html).toContain('data-hue="private"');
  }
  for (const { html, text } of views(shared)) {
    expect(text).toContain("Dentist");
    expect(text).not.toContain("Private");
    expect(html).not.toContain('data-hue="private"');
  }
});

const card = (it: CalendarEvent, calls: object = {}) =>
  draw(
    <EventCard
      entry={entriesBetween([it], day, new Date(2027, 2, 9))[0]}
      anchor={{} as DOMRect}
      snapshot={snapshotOf(it)}
      me="ada"
      canEdit
      canAnswer
      guestApi={calls as never}
      answersApi={calls as never}
      meetingLink={() => ""}
      eventLink={() => "https://connect.example/?event=secret-id"}
      onJoin={nothing}
      onEdit={nothing}
      onRemove={async () => true}
      onAnswer={nothing}
      onCopy={nothing}
      notify={nothing}
      onClose={nothing}
    />,
  );

it("shows a private event without people, answers or links to pass on", () => {
  const asked = vi.fn();
  const calls = new Proxy({}, { get: (_, name) => asked(name) });
  const { html, text } = card(event, calls);
  expect(text).toContain("Private. Only on this device");
  expect(text).toContain("Join the call");
  expect(html).toContain('aria-label="Edit event"');
  expect(html).toContain('aria-label="Delete event"');
  expect(text).not.toMatch(/guest|coming|Created by/i);
  // Connect counts presses on links, so there is none with its address.
  expect(html).not.toMatch(/Copy|Download|Email|<a |secret-id|meet.example\//);
  expect(asked).not.toHaveBeenCalled();
  const team = card(shared);
  expect(team.html).toContain("Copy a link to this event");
  expect(team.text).toContain("Are you coming?");
});

const planOf = (more: Partial<EventForm>, of?: CalendarEvent): Plan => {
  const draft = { start, end, allDay: false, guests: [], event: of };
  return {
    ...{ id: 1, event: of, form: { ...formOf(draft, true), ...more } },
    ...{ range: { start, end }, isFull: false, isAsking: false },
    ...{ isSaving: false, problem: null, asked: 0 },
  };
};
const fields = (plan: Plan, calendars = BOTH) =>
  draw(
    <EventFields
      plan={plan}
      snapshot={snapshotOf()}
      me="ada"
      live
      calendars={calendars}
      onChange={nothing}
    />,
  ).text;

it("asks first in which calendar, and takes guests and the room away", () => {
  const open = fields(planOf({}));
  expect(open.trim()).toMatch(/^Team Private/);
  expect(open).toMatch(/Meeting room.*Guests/);
  const mine = fields(planOf({ calendar: "private" }));
  expect(mine).toContain("Only you see this, and only in this browser.");
  expect(mine).toMatch(/Other link No call/);
  expect(mine).not.toMatch(/Meeting room|Guests/);
  expect(fields(planOf({}), BOTH.slice(0, 1))).not.toContain("Private");
});

it("says what moving an event to the other calendar means", () => {
  expect(fields(planOf({ calendar: "private" }, shared))).toContain(
    "Others may have seen it already, and its guests are taken off.",
  );
  expect(fields(planOf({ calendar: "shared" }, event))).toContain(
    "Everyone here will see it.",
  );
  expect(fields(planOf({}, event))).not.toContain("may have seen it");
});

it("has the choice in the half-open card too", () => {
  const half = (more: Partial<EventForm>, calendars = BOTH) => {
    const planning = { plan: planOf(more), calendars } as Planning;
    return draw(<PlanCard planning={planning} me="ada" />).text;
  };
  expect(half({})).toMatch(/Team Private.*Add people/);
  expect(half({ calendar: "private" })).toContain("Only you see this");
  expect(half({ calendar: "private" })).not.toContain("Add people");
  expect(half({}, [])).not.toContain("Private");
});

const mineOf = (more: Partial<Mine>): Mine => ({
  ...{ status: "ready", isMade: false, events: [], error: null },
  run: async () => true,
  bringIn: async () => 0,
  remove: nothing,
  ...more,
});

it("lists both calendars, and only the shared one to who isn't signed in", () => {
  const list = (status: Mine["status"]) =>
    draw(
      <Calendars
        name="Team"
        shown={{ shared: true, private: false }}
        mine={mineOf({ status })}
      />,
    );
  const { html, text } = list("ready");
  expect(text).toContain("Team Everyone here sees it");
  expect(text).toContain("Private Only on this device");
  expect(html.match(/<label/g)).toHaveLength(2);
  expect(html.match(/checked=""/g)).toHaveLength(1);
  expect(list("off").text).not.toContain("Private");
});

it("says in the settings where it is, and offers what there is to do", () => {
  const section = (more: Partial<Mine>) =>
    draw(<PrivateSection mine={mineOf(more)} />).text;
  const made = section({ isMade: true, events: [event] });
  expect(made).toContain("It's kept only in this browser, on this device.");
  expect(made).toContain("Clearing this browser's data removes it");
  expect(made).toMatch(/Save a copy.*Bring in a copy.*Delete private calendar/);
  expect(section({})).not.toContain("Delete private calendar");
  expect(section({ status: "off" })).toBe("");
  const bad = section({ status: "damaged", isMade: true, error: "Oh no." });
  expect(bad).toMatch(/Oh no.*Bring in a copy.*Start a new one/);
});

it("says above the calendar that a private one can't be read", () => {
  const notice = (more: Partial<Mine>) =>
    draw(<PrivateNotice mine={mineOf(more)} notify={nothing} />).text;
  expect(notice({})).toBe("");
  expect(notice({ status: "damaged", error: "Oh no." })).toMatch(
    /Oh no.*Bring in a copy.*Start a new one/,
  );
});

it("says what a copy brought in", () => {
  expect(broughtIn(1, 0)).toBe("1 event brought in.");
  expect(broughtIn(3, 2)).toBe(
    "3 events brought in. 2 events in the file couldn't be read.",
  );
  expect(broughtIn(0, 0)).toBe("Everything in this copy is here already.");
});
