import { useMemo, useState, type ReactNode } from "react";
import {
  dateKey,
  formatDay,
  formatMonth,
  formatWeekday,
  isSameDay,
  monthDays,
  shiftDate,
} from "../lib/schedule.js";
import { useWeekStart } from "../lib/week-start.js";
import { Icon } from "./icons.js";
import { IconButton } from "./ui.js";

/** Three to a row. The year itself stands in the second one. */
export const YEARS_PER_PAGE = 12;
export const firstYear = (year: number, page = 0) =>
  year - 4 + page * YEARS_PER_PAGE;
export const yearsTitle = (first: number) =>
  `${first} – ${first + YEARS_PER_PAGE - 1}`;

/** The same day of another year, or the last one its month has there. */
export const inYear = (date: Date, year: number) =>
  shiftDate(date, "month", (year - date.getFullYear()) * 12);

/** What the card shows, between the ways to what lies beside it. */
export function PickerHead({
  children,
  unit,
  isLarge = false,
  isYears = false,
  onYears,
  onPage,
}: {
  children: ReactNode;
  unit: "month" | "years";
  /** Under a finger. */
  isLarge?: boolean;
  /** Whether the years are shown. */
  isYears?: boolean;
  onYears: () => void;
  onPage: (by: -1 | 1) => void;
}) {
  const size = isLarge ? "size-11" : "size-8 text-sm";
  return (
    <div className="flex items-center justify-between">
      <h2>
        <button
          type="button"
          aria-expanded={isYears}
          title={isYears ? "Back to the months" : "Choose a year"}
          onClick={onYears}
          className={`flex items-center gap-1 rounded-full px-2 text-sm font-medium tabular-nums transition hover:bg-(--cal-hover) ${isLarge ? "h-11" : "h-8"}`}
        >
          {children}
          <Icon
            name="down"
            className={`text-xs text-(--cal-dim) transition-transform ${isYears ? "rotate-180" : ""}`}
          />
        </button>
      </h2>
      <div className="flex">
        <IconButton
          icon="left"
          label={`Previous ${unit}`}
          className={size}
          onClick={() => onPage(-1)}
        />
        <IconButton
          icon="right"
          label={`Next ${unit}`}
          className={size}
          onClick={() => onPage(1)}
        />
      </div>
    </div>
  );
}

const DAYS = "grid grid-cols-7 place-items-center tabular-nums";
/** Smaller on a phone that lies on its side. */
const LARGE_DAY = "size-10 [@media(max-height:480px)]:size-8!";

const look = (isNow: boolean, isSelected: boolean, isDim = false) =>
  isNow
    ? "bg-(--cal-accent) font-semibold text-(--cal-on-accent)"
    : isSelected
      ? "bg-(--cal-soft) text-(--cal-on-soft)"
      : `hover:bg-(--cal-hover) ${isDim ? "text-(--cal-dim) opacity-60" : ""}`;

/** The first letters of the weekdays, over the columns of `MonthDays`. */
export function WeekdayLetters({ isLarge = false }: { isLarge?: boolean }) {
  useWeekStart();
  return (
    <div className={`${DAYS} mt-1 ${isLarge ? "text-sm" : "text-xs"}`}>
      {monthDays(new Date())
        .slice(0, 7)
        .map((day) => (
          <span key={day.getDay()} className="py-1 text-(--cal-dim)">
            {formatWeekday(day).slice(0, 1)}
          </span>
        ))}
    </div>
  );
}

/** The six weeks around a month, to pick a day from. */
export function MonthDays({
  month,
  selected,
  isLarge = false,
  onDate,
}: {
  month: Date;
  selected: Date;
  isLarge?: boolean;
  onDate: (date: Date) => void;
}) {
  const firstDay = useWeekStart();
  const days = useMemo(() => monthDays(month), [month, firstDay]);
  const today = new Date();
  return (
    <div
      className={`${DAYS} mt-0.5 gap-y-0.5 ${isLarge ? "text-sm" : "text-xs"}`}
    >
      {days.map((day) => {
        const isSelected = isSameDay(day, selected);
        const isOutside = day.getMonth() !== month.getMonth();
        return (
          <button
            key={dateKey(day)}
            type="button"
            aria-label={formatDay(day)}
            aria-pressed={isSelected}
            onClick={() => onDate(day)}
            className={`grid place-items-center rounded-full ${isLarge ? LARGE_DAY : "size-8"} ${look(isSameDay(day, today), isSelected, isOutside)}`}
          >
            {day.getDate()}
          </button>
        );
      })}
    </div>
  );
}

/** Twelve years, to pick one from. They fill the room of the days. */
export function Years({
  first,
  selected,
  isLarge = false,
  onYear,
}: {
  first: number;
  selected: number;
  isLarge?: boolean;
  onYear: (year: number) => void;
}) {
  const now = new Date().getFullYear();
  return (
    <div
      className={`grid h-full grid-cols-3 place-items-center tabular-nums ${isLarge ? "text-base" : "text-sm"}`}
    >
      {Array.from({ length: YEARS_PER_PAGE }, (_, index) => {
        const year = first + index;
        return (
          <button
            key={year}
            type="button"
            aria-pressed={year === selected}
            onClick={() => onYear(year)}
            className={`grid place-items-center rounded-full ${isLarge ? "h-11 w-22" : "h-8 w-16"} ${look(year === now, year === selected)}`}
          >
            {year}
          </button>
        );
      })}
    </div>
  );
}

export function MiniMonth({
  date,
  onDate,
}: {
  date: Date;
  onDate: (date: Date) => void;
}) {
  const [shown, setShown] = useState(date);
  const [followed, setFollowed] = useState(date);
  /** The first of the years to choose from, or null for a month's days. */
  const [first, setFirst] = useState<number | null>(null);
  const year = shown.getFullYear();
  // The small month follows the main view, and can be paged on its own.
  if (followed !== date) {
    setFollowed(date);
    setShown(date);
    setFirst(null);
  }
  const isYears = first !== null;
  return (
    <section aria-label="Pick a date">
      <PickerHead
        unit={isYears ? "years" : "month"}
        isYears={isYears}
        onYears={() => setFirst(isYears ? null : firstYear(year))}
        onPage={(by) =>
          isYears
            ? setFirst(first + by * YEARS_PER_PAGE)
            : setShown(shiftDate(shown, "month", by))
        }
      >
        {isYears ? yearsTitle(first) : formatMonth(shown)}
      </PickerHead>
      <div className="relative">
        {/* The days keep the room while the years are shown. */}
        <div inert={isYears} className={isYears ? "invisible" : ""}>
          <WeekdayLetters />
          <MonthDays month={shown} selected={date} onDate={onDate} />
        </div>
        {isYears && (
          <div className="absolute inset-0">
            <Years
              first={first}
              selected={year}
              onYear={(chosen) => {
                setShown(inYear(shown, chosen));
                setFirst(null);
              }}
            />
          </div>
        )}
      </div>
    </section>
  );
}
