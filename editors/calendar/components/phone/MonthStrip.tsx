import { Fragment, useLayoutEffect, useRef, useState } from "react";
import { prefersStill } from "../../lib/phone/screen.js";
import {
  formatMonth,
  formatShortMonth,
  pagesBetween,
} from "../../lib/schedule.js";

/** So many years lie on either side; the row starts anew before they end. */
const AROUND = 5;
/** What stays in sight of the month before, in pixels. */
const BEFORE = 60;

type Props = {
  month: Date;
  onMonth: (month: Date) => void;
  onYears: () => void;
};

/**
 * The months in a row, to run through with a finger. The one that is shown is
 * marked and comes into sight; between two years stands the later one.
 */
export function MonthStrip(props: Props) {
  const year = props.month.getFullYear();
  const [middle, setMiddle] = useState(year);
  if (Math.abs(year - middle) >= AROUND) setMiddle(year);
  // Anew for other years: the browser may bring back where the old row stood.
  return <Row key={middle} {...props} middle={middle} />;
}

function Row({ month, middle, onMonth, onYears }: Props & { middle: number }) {
  const strip = useRef<HTMLDivElement>(null);
  const shown = `${month.getFullYear()}-${month.getMonth()}`;
  const last = useRef<Date | null>(null);
  useLayoutEffect(() => {
    const row = strip.current;
    const chip = row?.querySelector<HTMLElement>("[aria-pressed=true]");
    if (!row || !chip) return;
    const isNear =
      last.current !== null &&
      Math.abs(pagesBetween(last.current, month, "month")) <= 12;
    last.current = month;
    row.scrollTo({
      left: chip.offsetLeft - BEFORE,
      behavior: isNear && !prefersStill() ? "smooth" : "instant",
    });
  }, [shown]);
  const today = new Date();
  const years = Array.from(
    { length: 2 * AROUND + 1 },
    (_, index) => middle - AROUND + index,
  );
  return (
    <div
      ref={strip}
      role="group"
      aria-label="Months"
      className="relative flex touch-pan-x overflow-x-auto overscroll-x-contain px-3 [scrollbar-width:none]"
    >
      {years.map((each) => (
        <Fragment key={each}>
          <button
            type="button"
            tabIndex={-1}
            aria-label={`${each}, choose a year`}
            onClick={onYears}
            className="h-12 shrink-0 px-2.5 text-sm font-medium text-(--cal-dim) tabular-nums"
          >
            {each}
          </button>
          {Array.from({ length: 12 }, (_, index) => {
            const start = new Date(each, index, 1);
            const isShown = pagesBetween(start, month, "month") === 0;
            const isNow = pagesBetween(start, today, "month") === 0;
            return (
              <button
                key={index}
                type="button"
                // The arrows above do the same for a keyboard.
                tabIndex={isShown ? 0 : -1}
                aria-label={formatMonth(start)}
                aria-pressed={isShown}
                onClick={() => onMonth(start)}
                className="group grid h-12 shrink-0 place-items-center px-1"
              >
                <span
                  className={`grid h-8 min-w-13 place-items-center rounded-full px-3 text-sm group-aria-pressed:bg-(--cal-soft)! group-aria-pressed:font-medium group-aria-pressed:text-(--cal-on-soft)! ${isNow ? "text-(--cal-accent)" : ""} bg-(--cal-hover)`}
                >
                  {formatShortMonth(start)}
                </span>
              </button>
            );
          })}
        </Fragment>
      ))}
    </div>
  );
}
