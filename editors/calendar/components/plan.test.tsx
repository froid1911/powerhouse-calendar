/** How what is planned is drawn in the week, in the month and in its card. */
import { renderToString } from "react-dom/server";
import { expect, it } from "vitest";
import type { CalendarEvent, CalendarSnapshot } from "../lib/api.js";
import { formOf } from "../lib/event-form.js";
import { addDays } from "../lib/schedule.js";
import type { Plan, Planning } from "../lib/use-plan.js";
import { MonthGrid } from "./MonthGrid.js";
import { PlanCard } from "./PlanCard.js";
import { TimeGrid } from "./TimeGrid.js";

const nothing = () => undefined;
const monday = new Date(2027, 2, 8);
const days = Array.from({ length: 7 }, (_, index) => addDays(monday, index));

/** A whole day, or some of them, counted from Monday. */
const wholeDays = (id: string, from: number, count: number): CalendarEvent => ({
  ...{ id, title: id, description: null, location: null, createdBy: "ada" },
  startAt: `2027-03-${String(8 + from).padStart(2, "0")}T00:00:00.000Z`,
  endAt: `2027-03-${String(8 + from + count).padStart(2, "0")}T00:00:00.000Z`,
  ...{ allDay: true, timezone: "UTC", status: "PLANNED", conference: "NONE" },
  ...{ conferenceUrl: null, roomId: null, color: null, reminders: [] },
  ...{ recurrence: null, recurrenceUntil: null, updatedAt: "", attendees: [] },
});
const snapshotOf = (...events: CalendarEvent[]) =>
  ({
    ...{ events, members: [], availability: [], defaultDurationMinutes: 30 },
  }) as unknown as CalendarSnapshot;

function planOf(
  range: Plan["range"],
  allDay: boolean,
  more: Partial<Plan> = {},
): Plan {
  const draft = { ...range, allDay, guests: [], event: more.event };
  return {
    ...{ id: 1, form: formOf(draft, false), range, isFull: false, asked: 0 },
    ...{ isAsking: false, isSaving: false, isMakingRoom: false },
    ...{ roomProblem: null, problem: null, ...more },
  };
}
const wholeDay = (index: number) => ({
  start: days[index],
  end: addDays(days[index], 1),
});

/** The first element whose tag has all of these in it. */
const tagWith = (html: string, ...parts: string[]) =>
  html
    .match(/<[a-z]+[^>]*>/g)
    ?.find((tag) => parts.every((part) => tag.includes(part)));

const week = (plan: Plan, ...events: CalendarEvent[]) =>
  renderToString(
    <TimeGrid
      snapshot={snapshotOf(...events)}
      days={days}
      me="ada"
      plan={plan}
      canCreate
      canEdit={() => true}
      onOpen={nothing}
      onCreate={nothing}
      onMark={nothing}
      onOpenPlan={nothing}
      onMove={nothing}
      onSelectDay={nothing}
    />,
  );

it("marks a whole day in the first row that is free on it", () => {
  const plan = planOf(wholeDay(2), true);
  const rowOf = (html: string) =>
    tagWith(html, "Planned for the whole day")?.match(/grid-row:(\d)/)?.[1];
  expect(rowOf(week(plan))).toBe("1");
  expect(rowOf(week(plan, wholeDays("Fair", 0, 2)))).toBe("1");
  expect(rowOf(week(plan, wholeDays("Fair", 1, 3)))).toBe("2");
});

const month = (plan: Plan | null, onOpenPlan?: () => void) =>
  renderToString(
    <MonthGrid
      snapshot={snapshotOf()}
      date={monday}
      me="ada"
      plan={plan}
      onOpen={nothing}
      onPick={nothing}
      onOpenPlan={onOpenPlan}
      onSelectDay={nothing}
    />,
  );

it("marks a day of the month, and the mark can be pressed", () => {
  const start = new Date(2027, 2, 10, 9);
  const plan = planOf({ start, end: new Date(2027, 2, 10, 9, 30) }, false);
  expect(month(plan, nothing).match(/aria-label="Planned: /g)).toHaveLength(1);
  expect(tagWith(month(plan, nothing), "Planned: ")).toContain("data-mark");
  // Without a form to open, a press on it goes to the calendar.
  expect(tagWith(month(plan), "Planned: ")).not.toContain("data-mark");
  expect(month(null)).not.toContain("Planned: ");
});

it("asks about the event, or about its changes", () => {
  const ask = (event?: CalendarEvent) => {
    const plan = planOf(wholeDay(2), true, { isAsking: true, event });
    const planning = { plan, calendars: [] as unknown } as Planning;
    return renderToString(<PlanCard planning={planning} me="ada" />);
  };
  expect(ask()).toContain("Discard this event?");
  expect(ask(wholeDays("Fair", 1, 3))).toContain("Discard your changes?");
});
