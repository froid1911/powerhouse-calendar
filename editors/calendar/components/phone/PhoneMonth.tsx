import { useState } from "react";
import type { CalendarSnapshot } from "../../lib/api.js";
import { usePager } from "../../lib/phone/use-pager.js";
import { pagesBetween, shiftDate, startOfDay } from "../../lib/schedule.js";
import type { OpenEntry } from "../EventChip.js";
import { MonthGrid } from "../MonthGrid.js";

/** Months that a finger pages through. A press on a day leads to it. */
export function PhoneMonth({
  snapshot,
  date,
  me,
  onDate,
  onSidebar,
  onOpen,
  onSelectDay,
}: {
  snapshot: CalendarSnapshot;
  date: Date;
  me: string;
  onDate: (date: Date) => void;
  onSidebar: () => void;
  onOpen: OpenEntry;
  onSelectDay: (day: Date) => void;
}) {
  const [anchor] = useState(() => startOfDay(date));
  const at = pagesBetween(anchor, date, "month");
  const { surface, track, pages } = usePager(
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
            inert={page !== at}
            className="absolute inset-y-0 w-full"
            style={{ left: `${page * 100}%` }}
          >
            <MonthGrid
              snapshot={snapshot}
              date={shiftDate(anchor, "month", page)}
              me={me}
              plan={null}
              isSmall
              onOpen={onOpen}
              onPick={onSelectDay}
              onSelectDay={onSelectDay}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
