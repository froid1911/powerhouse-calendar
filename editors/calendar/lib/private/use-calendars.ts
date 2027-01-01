/** The shared calendar and one's own private one, side by side. */
import { useMemo } from "react";
import { can } from "../../../../lib/schedule.js";
import type { CalendarSnapshot } from "../api.js";
import type { Calendar } from "../use-calendar.js";
import {
  useShownCalendars,
  withPrivate,
  type CalendarKind,
  type CalendarOption,
  type Shown,
} from "./calendars.js";
import type { Write } from "./save-event.js";
import { usePrivateCalendar, type Mine } from "./use-private-calendar.js";

export type Calendars = {
  mine: Mine;
  shown: Shown;
  /** Everything there is: for reminders, and for what is open. */
  all: CalendarSnapshot | null;
  /** What the views draw: without a calendar that is switched off. */
  inView: CalendarSnapshot | null;
  /** Whether the reader may plan something that everybody sees. */
  mayShare: boolean;
  /** Those that the reader may put an event in. */
  options: CalendarOption[];
  /** Where a new event goes, unless somebody is invited. */
  usual: CalendarKind;
  /** Every change goes to the calendar that the event is in. */
  write: Write;
};

export function useCalendars(calendar: Calendar): Calendars {
  const { snapshot, me, identity, run, notify } = calendar;
  const shown = useShownCalendars();
  const name = me?.name ?? identity.name;
  const mine = usePrivateCalendar({ ...identity, name }, notify);
  const { events } = mine;
  const all = useMemo(
    () => snapshot && withPrivate(snapshot, events),
    [snapshot, events],
  );
  const inView = useMemo(
    () => snapshot && withPrivate(snapshot, events, shown),
    [snapshot, events, shown],
  );
  const mayShare = me ? can(me.role, "createEvent", true) : false;
  const hasPrivate = mine.status === "ready";
  const options: CalendarOption[] = [
    ...(mayShare && snapshot
      ? [{ value: "shared", label: snapshot.name } as const]
      : []),
    ...(hasPrivate ? [{ value: "private", label: "Private" } as const] : []),
  ];
  return {
    ...{ mine, shown, all, inView, mayShare, options },
    usual: !mayShare || (!shown.shared && hasPrivate) ? "private" : "shared",
    write: (kind, what, change, onError) =>
      kind === "private"
        ? mine.run(what, change, onError)
        : run(what, change, onError),
  };
}
