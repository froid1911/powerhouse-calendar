import { useState } from "react";
import { usePager } from "../../lib/phone/use-pager.js";
import { shiftDate } from "../../lib/schedule.js";
import { MonthDays, MonthHead, WeekdayLetters } from "../MiniMonth.js";

/** The card under the title. A finger pages through its months, wherever it lies. */
export function PhoneDatePicker({
  date,
  onDate,
}: {
  date: Date;
  onDate: (date: Date) => void;
}) {
  const [anchor] = useState(date);
  const [at, setAt] = useState(0);
  const turn = (by: -1 | 1) => setAt(at + by);
  const { surface, track, pages } = usePager(at, turn);
  return (
    <section
      ref={surface}
      aria-label="Pick a date"
      className="cal-pop absolute inset-x-0 top-0 z-20 mx-auto max-w-sm touch-pan-y overflow-clip rounded-b-3xl bg-(--cal-raised) pt-1 pb-4 shadow-(--cal-shadow) select-none"
    >
      <div className="px-4">
        <MonthHead
          isLarge
          month={shiftDate(anchor, "month", at)}
          onPage={turn}
        />
        <WeekdayLetters isLarge />
      </div>
      <div ref={track} className="grid">
        {pages.map((page) => (
          <div
            key={page}
            inert={page !== at}
            className="col-start-1 row-start-1 px-4"
            style={{ transform: `translateX(${page * 100}%)` }}
          >
            <MonthDays
              isLarge
              month={shiftDate(anchor, "month", page)}
              selected={date}
              onDate={onDate}
            />
          </div>
        ))}
      </div>
    </section>
  );
}
