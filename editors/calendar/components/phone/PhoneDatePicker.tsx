import { useState } from "react";
import { useBack } from "../../lib/phone/back.js";
import { usePager } from "../../lib/phone/use-pager.js";
import { formatMonth, pagesBetween, shiftDate } from "../../lib/schedule.js";
import {
  firstYear,
  inYear,
  MonthDays,
  PickerHead,
  WeekdayLetters,
  Years,
  yearsTitle,
} from "../MiniMonth.js";
import { MonthStrip } from "./MonthStrip.js";

/**
 * The card under the title. A finger pages through its months, runs through
 * the row of them below, and goes to the years by the year.
 */
export function PhoneDatePicker({
  date,
  onDate,
}: {
  date: Date;
  onDate: (date: Date) => void;
}) {
  const [anchor] = useState(date);
  const [at, setAt] = useState(0);
  const [isYears, setYears] = useState(false);
  const month = shiftDate(anchor, "month", at);
  const goTo = (to: Date) => {
    setAt(pagesBetween(anchor, to, "month"));
    setYears(false);
  };
  const turn = (by: -1 | 1) => setAt(at + by);
  const { surface, track, pages } = usePager(at, turn);
  useBack(isYears, () => setYears(false));
  return (
    <section
      aria-label="Pick a date"
      className="cal-pop absolute inset-x-0 top-0 z-20 mx-auto grid max-h-full max-w-sm overflow-x-hidden overflow-y-auto overscroll-contain rounded-b-3xl bg-(--cal-raised) shadow-(--cal-shadow) select-none *:col-start-1 *:row-start-1"
    >
      {/* The years cover the months, which keep the room. */}
      <div inert={isYears} className="min-w-0 pt-1 pb-2">
        <div ref={surface} className="touch-pan-y overflow-x-clip">
          <div className="px-4">
            <PickerHead
              isLarge
              unit="month"
              onYears={() => setYears(true)}
              onPage={turn}
            >
              {formatMonth(month)}
            </PickerHead>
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
        </div>
        <MonthStrip
          month={month}
          onMonth={goTo}
          onYears={() => setYears(true)}
        />
      </div>
      {isYears && (
        <YearPages
          year={month.getFullYear()}
          onYear={(year) => goTo(inYear(month, year))}
          onClose={() => setYears(false)}
        />
      )}
    </section>
  );
}

/** Twelve years at a time, which a finger pages through as well. */
function YearPages({
  year,
  onYear,
  onClose,
}: {
  year: number;
  onYear: (year: number) => void;
  onClose: () => void;
}) {
  const [at, setAt] = useState(0);
  const turn = (by: -1 | 1) => setAt(at + by);
  const { surface, track, pages } = usePager(at, turn);
  return (
    <div
      ref={surface}
      className="cal-fade z-1 flex min-w-0 touch-pan-y flex-col overflow-x-clip bg-(--cal-raised) pt-1 pb-3"
    >
      <div className="px-4">
        <PickerHead
          isLarge
          isYears
          unit="years"
          onYears={onClose}
          onPage={turn}
        >
          {yearsTitle(firstYear(year, at))}
        </PickerHead>
      </div>
      <div ref={track} className="grid min-h-0 flex-1">
        {pages.map((page) => (
          <div
            key={page}
            inert={page !== at}
            className="col-start-1 row-start-1 px-4"
            style={{ transform: `translateX(${page * 100}%)` }}
          >
            <Years
              isLarge
              first={firstYear(year, page)}
              selected={year}
              onYear={onYear}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
