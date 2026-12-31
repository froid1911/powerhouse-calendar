import { memo, useMemo, useState } from "react";
import type { CalendarSnapshot } from "../../lib/api.js";
import { usePager } from "../../lib/phone/use-pager.js";
import {
  dateKey,
  pagesBetween,
  shiftDate,
  startOfDay,
} from "../../lib/schedule.js";
import { useNow } from "../../lib/use-now.js";
import { useSteady } from "../../lib/use-steady.js";
import type { OpenEntry } from "../EventChip.js";
import { MonthGrid } from "../MonthGrid.js";

/** Months that a finger pages through. A press on a day leads to it. */
export function PhoneMonth({
  snapshot,
  date,
  me,
  onDate,
  onSidebar,
  ...on
}: {
  snapshot: CalendarSnapshot;
  date: Date;
  me: string;
  onDate: (date: Date) => void;
  onSidebar: () => void;
  onOpen: OpenEntry;
  onSelectDay: (day: Date) => void;
}) {
  const today = dateKey(useNow());
  const onOpen = useSteady(on.onOpen);
  const onSelectDay = useSteady(on.onSelectDay);
  const [anchor] = useState(() => startOfDay(date));
  const at = pagesBetween(anchor, date, "month");
  const { surface, track, pages, settled } = usePager(
    at,
    (by) => onDate(shiftDate(date, "month", by)),
    onSidebar,
  );
  return (
    <div
      ref={surface}
      className="relative h-full touch-pan-y overflow-clip select-none"
    >
      <div ref={track} className="absolute inset-0">
        {pages.map((page) => (
          <div
            key={page}
            inert={page !== settled}
            className="absolute inset-y-0 w-full"
            style={{ left: `${page * 100}%` }}
          >
            <MonthPage
              page={page}
              anchor={anchor}
              today={today}
              snapshot={snapshot}
              me={me}
              onOpen={onOpen}
              onSelectDay={onSelectDay}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

const MonthPage = memo(function MonthPage({
  page,
  anchor,
  snapshot,
  me,
  onOpen,
  onSelectDay,
}: {
  page: number;
  anchor: Date;
  /** A new day draws the page anew. */
  today: string;
  snapshot: CalendarSnapshot;
  me: string;
  onOpen: OpenEntry;
  onSelectDay: (day: Date) => void;
}) {
  const date = useMemo(() => shiftDate(anchor, "month", page), [anchor, page]);
  return (
    <MonthGrid
      snapshot={snapshot}
      date={date}
      me={me}
      plan={null}
      isSmall
      onOpen={onOpen}
      onPick={onSelectDay}
      onSelectDay={onSelectDay}
    />
  );
});
