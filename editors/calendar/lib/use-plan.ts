/**
 * An event that is being planned: its time is marked in the calendar, and a
 * card below holds the rest. The card is half open first, and opens in full.
 */
import { useRef, useState } from "react";
import type { CalendarEvent, EventInput } from "./api.js";
import type { CalendarKind, CalendarOption } from "./private/calendars.js";
import { plainError } from "./plain-error.js";
import {
  formOf,
  inputOf,
  isTouched,
  problemOf,
  rangeOf,
  withRange,
  type Draft,
  type EventForm,
  type Range,
} from "./event-form.js";

export type Plan = {
  id: number;
  event?: CalendarEvent;
  form: EventForm;
  /** The time that is marked: the last one that made sense. */
  range: Range;
  isFull: boolean;
  /** It asks whether what was typed may go. */
  isAsking: boolean;
  isSaving: boolean;
  /** The meeting room of a private event is being made. */
  isMakingRoom: boolean;
  /** Why there is no room, after somebody asked for one. */
  roomProblem: string | null;
  problem: string | null;
  /** How often it asked, so that "back" on a phone counts each time. */
  asked: number;
};

/** Meeting rooms for private events: the shared calendar knows nothing of them. */
export type Rooms = {
  /** Whether the reader may open one here. */
  mayMake: boolean;
  make: () => Promise<string>;
  linkOf: (roomId: string) => string;
};

export type Planning = ReturnType<typeof usePlan>;

let count = 0;

export function usePlan(
  live: boolean,
  /** Those that an event can be in. */
  calendars: CalendarOption[],
  onSave: (
    input: EventInput,
    calendar: CalendarKind,
    event?: CalendarEvent,
  ) => Promise<boolean>,
  rooms: Rooms,
) {
  const [plan, setPlan] = useState<Plan | null>(null);
  const first = useRef<EventForm | null>(null);

  const patch = (more: Partial<Plan>) =>
    setPlan((before) => before && { ...before, ...more });
  const change = (form: EventForm) =>
    setPlan(
      (before) =>
        before && {
          ...before,
          form,
          range: rangeOf(form) ?? before.range,
          isAsking: false,
          roomProblem: null,
          problem: null,
        },
    );
  const isTyped = () =>
    Boolean(
      plan && first.current && isTouched(plan.form, first.current, !plan.event),
    );

  return {
    plan,
    calendars,
    rooms,
    isTyped,
    start(draft: Draft, isFull = false) {
      const form = formOf(draft, live);
      first.current = form;
      setPlan({
        ...{ id: ++count, event: draft.event, form, isFull },
        range: { start: draft.start, end: draft.end },
        ...{ isAsking: false, isSaving: false, isMakingRoom: false },
        ...{ roomProblem: null, problem: null, asked: 0 },
      });
    },
    change,
    /** At once and not with the event, so that the link can be sent already. */
    async makeRoom() {
      if (!plan || plan.isMakingRoom) return;
      if (plan.form.roomId) return change({ ...plan.form, conference: "ROOM" });
      patch({ isMakingRoom: true, roomProblem: null });
      const made = await rooms.make().then(
        (roomId) => ({ form: { conference: "ROOM", roomId } as const }),
        (cause: unknown) => ({
          form: {},
          roomProblem: plainError(cause, "make the meeting room"),
        }),
      );
      setPlan((now) => {
        if (now?.id !== plan.id) return now;
        const form = { ...now.form, ...made.form };
        return { ...now, ...made, form, isMakingRoom: false };
      });
    },
    /** From the calendar: the mark was moved, or another time was dragged. */
    mark(range: Range, allDay = false) {
      if (plan) change(withRange(plan.form, range, allDay));
    },
    open: () => patch({ isFull: true, isAsking: false }),
    shrink: () => patch({ isFull: false }),
    /** Clears it, and asks first where something typed would be lost. */
    close() {
      if (!plan) return;
      // Being saved it stays, and "back" waits with it.
      if (plan.isSaving) patch({ asked: plan.asked + 1 });
      else if (isTyped())
        patch({ isAsking: !plan.isAsking, asked: plan.asked + 1 });
      else setPlan(null);
    },
    keep: () => patch({ isAsking: false }),
    discard: () => setPlan(null),
    async save() {
      if (!plan || plan.isSaving || plan.isMakingRoom) return;
      const range = rangeOf(plan.form);
      const problem = problemOf(plan.form);
      if (problem || !range) {
        patch({ problem, isFull: true, isAsking: false });
        return;
      }
      patch({ problem: null, isSaving: true, isAsking: false });
      const input = inputOf(plan.form, range, plan.event?.timezone);
      const isSaved = await onSave(input, plan.form.calendar, plan.event);
      setPlan((now) => {
        if (now?.id !== plan.id) return now;
        return isSaved ? null : { ...now, isSaving: false };
      });
    },
  };
}
