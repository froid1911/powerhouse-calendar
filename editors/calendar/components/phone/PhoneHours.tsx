import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import type { CalendarSnapshot } from "../../lib/api.js";
import type { Range } from "../../lib/event-form.js";
import { revealed, type Spot } from "../../lib/mark.js";
import { hourMin } from "../../lib/phone/touch.js";
import { usePager } from "../../lib/phone/use-pager.js";
import {
  addDays,
  addMinutes,
  atMinute,
  bannersOf,
  dateKey,
  entriesBetween,
  formatDay,
  formatHour,
  formatRange,
  formatClock,
  formatWeekday,
  inRows,
  isSameDay,
  laidOut,
  pagesBetween,
  partOf,
  startOfDay,
  weekDays,
  workingHours,
  type Entry,
} from "../../lib/schedule.js";
import { useNow } from "../../lib/use-now.js";
import type { Plan } from "../../lib/use-plan.js";
import { useSteady } from "../../lib/use-steady.js";
import { useWeekStart } from "../../lib/week-start.js";
import { EventChip, type OpenEntry } from "../EventChip.js";
import { OffHours } from "../OffHours.js";
import { PlanMark } from "../PlanMark.js";
import { EventTitle, spokenTitle } from "../private/EventTitle.js";
import { STRIP } from "./PlanSheet.js";

const HOUR_KEY = "calendar:hour";
const HOUR = 48;
/** The rows for whole days above the hours, and the height of one. */
const LANES = 3;
const LANE = 20;
/** The dates above them. */
const DATES = 56;

/**
 * So many minutes as a part of the day. Not in heights of an hour: two fingers
 * change that with every move, and the browser would go over every event.
 */
const size = (minutes: number) => `${(minutes / 1440) * 100}%`;

function storedHour(): number {
  try {
    const hour = Number(localStorage.getItem(HOUR_KEY));
    return hour >= 20 && hour <= 160 ? hour : HOUR;
  } catch {
    return HOUR;
  }
}

/** The days of a page, counted from the one that was shown first. */
function daysOf(anchor: Date, view: "day" | "week", page: number): Date[] {
  return view === "day"
    ? [addDays(anchor, page)]
    : weekDays(addDays(anchor, page * 7));
}

/** A day or a week of hours, which fingers page through and zoom. */
export function PhoneHours({
  snapshot,
  view,
  date,
  me,
  plan,
  covered,
  nowTurn,
  onDate,
  onSidebar,
  onMark,
  onHold,
  ...on
}: {
  snapshot: CalendarSnapshot;
  view: "day" | "week";
  date: Date;
  me: string;
  plan: Plan | null;
  /** How much of the hours the half-open card covers. */
  covered: number;
  /** Goes up when the reader wants to see the present. */
  nowTurn: number;
  onDate: (date: Date) => void;
  onSidebar: () => void;
  onOpen: OpenEntry;
  /** A free time was pressed. */
  onPick: (start: Date, end: Date, allDay: boolean) => void;
  onMark: (range: Range) => void;
  onHold: (isHeld: boolean) => void;
  onOpenPlan: () => void;
  onSelectDay: (day: Date) => void;
}) {
  const now = useNow();
  const firstDay = useWeekStart();
  // A letter in the form or a held mark draws the calendar, but not its pages.
  const onOpen = useSteady(on.onOpen);
  const onPick = useSteady(on.onPick);
  const onOpenPlan = useSteady(on.onOpenPlan);
  const onSelectDay = useSteady(on.onSelectDay);
  const [anchor] = useState(() => startOfDay(date));
  const at = pagesBetween(anchor, date, view);
  const step = view === "week" ? 7 : 1;

  /** What scrolls: a whole day high. */
  const grid = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const hour = useRef(storedHour());
  const setHour = (height: number) => {
    hour.current = height;
    if (grid.current) grid.current.style.height = `${height * 24}px`;
  };
  const { surface, track, pages, settled } = usePager(
    at,
    (by) => onDate(addDays(date, by * step)),
    onSidebar,
    {
      scroller,
      hour: () => hour.current,
      low: () => hourMin(scroller.current?.clientHeight ?? 0),
      set: setHour,
      done: () => {
        try {
          localStorage.setItem(HOUR_KEY, String(Math.round(hour.current)));
        } catch {
          // Storage is blocked; the height lasts until the page closes.
        }
      },
    },
  );
  // It opens on the working day, or a little before now.
  useLayoutEffect(() => {
    setHour(hour.current);
    const from = Math.max(0, Math.min(new Date().getHours() - 1, 8));
    scroller.current?.scrollTo({ top: from * hour.current - 12 });
  }, []);
  useEffect(() => {
    if (!nowTurn) return;
    const area = scroller.current;
    const top = (minutesNow() / 60) * hour.current;
    area?.scrollTo({ top: top - area.clientHeight / 3, behavior: "smooth" });
  }, [nowTurn]);

  // The card comes from below, and what was marked stays in sight.
  const marked = plan && !plan.form.allDay ? plan : null;
  const markedId = marked && covered > 0 ? marked.id : null;
  useEffect(() => {
    const area = scroller.current;
    if (!marked || !area) return;
    const part = partOf(marked.range, startOfDay(marked.range.start));
    if (!part) return;
    const top = revealed(
      {
        top: (part.start / 60) * hour.current,
        bottom: (part.end / 60) * hour.current,
      },
      { top: area.scrollTop, height: area.clientHeight, covered },
    );
    if (top !== null) area.scrollTo({ top, behavior: "smooth" });
    // Only when it is marked, not while it is moved.
  }, [markedId]);

  const shown = useMemo(
    () => daysOf(anchor, view, at),
    [anchor, view, at, firstDay],
  );
  const banners = useMemo(
    () =>
      bannersOf(
        entriesBetween(snapshot.events, shown[0], addDays(shown.at(-1)!, 1)),
        shown,
      ),
    [snapshot.events, shown],
  );
  const isMarkedAllDay = Boolean(plan?.form.allDay);
  const lanes = Math.min(
    LANES,
    Math.max(
      isMarkedAllDay ? 1 : 0,
      ...banners.map((banner) => banner.lane + 1),
    ),
  );
  const range = plan?.range ?? null;
  const markTime =
    marked && shown.some((day) => partOf(marked.range, day))
      ? marked.range.start
      : null;

  return (
    <div ref={surface} className="flex h-full flex-col select-none">
      <div
        className="relative ml-11 shrink-0 overflow-clip border-b border-(--cal-line) transition-[height] duration-200"
        style={{ height: DATES + lanes * LANE + (lanes ? 6 : 0) }}
      >
        <div ref={track} className="absolute inset-0">
          {pages.map((page) => (
            <Beside key={page} isShown={page === settled}>
              <HeadPage
                page={page}
                anchor={anchor}
                view={view}
                firstDay={firstDay}
                today={dateKey(now)}
                snapshot={snapshot}
                me={me}
                marked={isMarkedAllDay ? range : null}
                onOpen={onOpen}
                onPick={onPick}
                onOpenPlan={onOpenPlan}
                onSelectDay={onSelectDay}
              />
            </Beside>
          ))}
        </div>
      </div>
      <div
        ref={scroller}
        className="min-h-0 flex-1 touch-pan-y overflow-x-clip overflow-y-auto overscroll-contain [scrollbar-width:none]"
      >
        <div ref={grid} className="flex" style={{ marginBottom: covered }}>
          <div className="relative w-11 shrink-0 text-[10px] text-(--cal-dim) tabular-nums">
            {Array.from({ length: 23 }, (_, index) => (
              <span
                key={index}
                className="absolute right-1.5 -translate-y-1/2 whitespace-nowrap"
                style={{ top: size((index + 1) * 60) }}
              >
                {formatHour(new Date(2000, 0, 1, index + 1))}
              </span>
            ))}
            {markTime && (
              <span
                className="absolute right-0.5 z-10 -translate-y-1/2 rounded bg-(--cal-accent) px-1 py-px font-semibold whitespace-nowrap text-(--cal-on-accent)"
                style={{
                  top: size(markTime.getHours() * 60 + markTime.getMinutes()),
                }}
              >
                {formatClock(markTime)}
              </span>
            )}
          </div>
          <div className="relative min-w-0 flex-1 overflow-clip">
            <div ref={track} className="absolute inset-0">
              {pages.map((page) => (
                <Beside key={page} isShown={page === settled}>
                  <HoursPage
                    page={page}
                    anchor={anchor}
                    view={view}
                    firstDay={firstDay}
                    now={now}
                    snapshot={snapshot}
                    me={me}
                    onOpen={onOpen}
                    onPick={onPick}
                  />
                </Beside>
              ))}
              {marked && (
                <MarkPages
                  pages={pages}
                  anchor={anchor}
                  view={view}
                  plan={marked}
                  hour={hour}
                  scroller={scroller}
                  onMark={onMark}
                  onHold={onHold}
                  onOpen={onOpenPlan}
                />
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

const minutesNow = () => {
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes();
};

/** Pages out of sight are there for the finger, not for Tab or a screen reader. */
const Beside = ({
  isShown,
  children,
}: {
  isShown: boolean;
  children: ReactNode;
}) => (
  <div inert={!isShown} className="contents">
    {children}
  </div>
);

const lies = (page: number): CSSProperties => ({ left: `${page * 100}%` });

type PageProps = {
  page: number;
  anchor: Date;
  view: "day" | "week";
  /** A new first day of the week draws the page anew. */
  firstDay: number;
  snapshot: CalendarSnapshot;
  me: string;
  onOpen: OpenEntry;
  onPick: (start: Date, end: Date, allDay: boolean) => void;
};

/** The dates of a page, and what takes whole days. */
const HeadPage = memo(function HeadPage({
  page,
  anchor,
  view,
  firstDay,
  today,
  snapshot,
  me,
  marked,
  onOpen,
  onPick,
  onOpenPlan,
  onSelectDay,
}: PageProps & {
  today: string;
  marked: Range | null;
  onOpenPlan: () => void;
  onSelectDay: (day: Date) => void;
}) {
  const days = useMemo(
    () => daysOf(anchor, view, page),
    [anchor, view, page, firstDay],
  );
  const banners = useMemo(
    () =>
      bannersOf(
        entriesBetween(snapshot.events, days[0], addDays(days.at(-1)!, 1)),
        days,
      ),
    [snapshot.events, days],
  );
  const planned = marked
    ? days.flatMap((day, index) =>
        day >= marked.start && day < marked.end ? [index] : [],
      )
    : [];
  const template = {
    gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))`,
  };
  /** What doesn't fit in the rows is a number, which leads to the day. */
  const { shown, more } = inRows(banners, LANES, days.length);
  return (
    <div className="absolute inset-y-0 w-full" style={lies(page)}>
      <div className="grid h-14" style={template}>
        {days.map((day) => {
          const isToday = dateKey(day) === today;
          return (
            <button
              key={dateKey(day)}
              type="button"
              aria-label={formatDay(day)}
              aria-current={isToday ? "date" : undefined}
              disabled={view === "day"}
              onClick={() => onSelectDay(day)}
              className={`flex flex-col items-center justify-center gap-0.5 ${view === "day" ? "w-14" : ""}`}
            >
              <span
                className={`text-[11px] leading-3 ${isToday ? "font-semibold text-(--cal-accent)" : "text-(--cal-dim)"}`}
              >
                {formatWeekday(day)}
              </span>
              <span
                className={`grid size-8 place-items-center rounded-full text-lg leading-none tabular-nums ${isToday ? "bg-(--cal-accent) font-medium text-(--cal-on-accent)" : ""}`}
              >
                {day.getDate()}
              </span>
            </button>
          );
        })}
      </div>
      <div
        className="absolute inset-x-0 top-14 bottom-0 grid content-start"
        style={{ ...template, gridAutoRows: LANE }}
      >
        {days.map((day, index) => (
          <div
            key={dateKey(day)}
            onClick={() => onPick(day, addDays(day, 1), true)}
            style={{ gridColumn: index + 1, gridRow: `1 / span ${LANES}` }}
          />
        ))}
        {planned.length > 0 && (
          <button
            type="button"
            data-mark=""
            aria-label="Planned for the whole day. Open the form"
            onClick={onOpenPlan}
            style={{
              gridColumn: `${planned[0] + 1} / ${planned.at(-1)! + 2}`,
              gridRow: 1,
            }}
            className="z-10 mx-px mb-0.5 rounded border-2 border-(--cal-accent) bg-(--cal-accent)/15"
          />
        )}
        {shown.map(({ entry, start, end, lane }) => (
          <EventChip
            key={entry.key}
            entry={entry}
            me={me}
            onOpen={onOpen}
            style={{
              gridColumn: `${start + 1} / ${end + 1}`,
              gridRow: lane + 1,
            }}
            className="mx-px mb-0.5 rounded px-1 text-[11px]! leading-[18px]! font-medium whitespace-nowrap"
          >
            <EventTitle event={entry.event} />
          </EventChip>
        ))}
        {days.map((day, index) =>
          more[index] > 0 ? (
            <button
              key={dateKey(day)}
              type="button"
              aria-label={`${more[index]} more on ${formatDay(day)}`}
              onClick={() => onSelectDay(day)}
              style={{ gridColumn: index + 1, gridRow: LANES }}
              className="px-1 text-left text-[11px] text-(--cal-dim)"
            >
              +{more[index]}
            </button>
          ) : null,
        )}
      </div>
    </div>
  );
});

/** The hours of a page with their events. A press marks a time. */
const HoursPage = memo(function HoursPage({
  page,
  anchor,
  view,
  firstDay,
  now,
  snapshot,
  me,
  onOpen,
  onPick,
}: PageProps & { now: Date }) {
  const days = useMemo(
    () => daysOf(anchor, view, page),
    [anchor, view, page, firstDay],
  );
  const entries = useMemo(
    () => entriesBetween(snapshot.events, days[0], addDays(days.at(-1)!, 1)),
    [snapshot.events, days],
  );
  return (
    <div
      className="absolute inset-y-0 grid w-full bg-[linear-gradient(to_bottom,var(--cal-line)_1px,transparent_1px)] bg-size-[100%_calc(100%/24)]"
      style={{
        ...lies(page),
        gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))`,
      }}
      onClick={(event) => {
        const box = event.currentTarget.getBoundingClientRect();
        const day = Math.floor(
          ((event.clientX - box.left) / box.width) * days.length,
        );
        const half = Math.floor(((event.clientY - box.top) / box.height) * 48);
        const start = atMinute(
          days[Math.min(days.length - 1, Math.max(0, day))],
          Math.min(47, Math.max(0, half)) * 30,
        );
        onPick(
          start,
          addMinutes(start, snapshot.defaultDurationMinutes),
          false,
        );
      }}
    >
      {days.map((day) => (
        <div
          key={dateKey(day)}
          className="relative border-l border-(--cal-line)"
        >
          {snapshot.availability.length > 0 && (
            <OffHours hours={workingHours(snapshot, day)} size={size} />
          )}
          {laidOut(entries, day, 20).map((part) => (
            <HourChip
              key={part.entry.key}
              {...part}
              me={me}
              isWide={view === "day"}
              isPast={part.entry.end < now}
              onOpen={onOpen}
            />
          ))}
          {isSameDay(day, now) && (
            <div
              className="pointer-events-none absolute inset-x-0 z-10 h-0.5 -translate-y-1/2 bg-(--cal-now)"
              style={{ top: size(now.getHours() * 60 + now.getMinutes()) }}
            >
              <span className="absolute top-1/2 -left-1 size-2.5 -translate-y-1/2 rounded-full bg-(--cal-now)" />
            </div>
          )}
        </div>
      ))}
    </div>
  );
});

function HourChip({
  entry,
  start,
  end,
  column,
  columns,
  me,
  isWide,
  isPast,
  onOpen,
}: {
  entry: Entry;
  start: number;
  end: number;
  column: number;
  columns: number;
  me: string;
  isWide: boolean;
  isPast: boolean;
  onOpen: OpenEntry;
}) {
  // One line that fits even the shortest event.
  const isShort = isWide && end - start < 45;
  const look = isShort
    ? "justify-center px-2.5 text-[11px]! leading-3.5!"
    : isWide
      ? "px-2.5 py-0.5 text-[13px]! leading-4.5!"
      : "px-1 py-px text-[10px]! leading-3!";
  return (
    <EventChip
      entry={entry}
      me={me}
      onOpen={onOpen}
      label={`${spokenTitle(entry.event)}, ${formatRange(entry.start, entry.end)}`}
      className={`absolute flex flex-col rounded-md ${look} ${isPast ? "saturate-50" : ""}`}
      style={{
        top: `calc(${size(start)} + 1px)`,
        height: `max(14px, calc(${size(end - start)} - 2px))`,
        left: `calc(${(column / columns) * 100}% + 1px)`,
        width: `calc(${100 / columns}% - 2px)`,
      }}
    >
      <span
        className={`font-semibold ${isShort ? "truncate" : isWide ? "[overflow-wrap:anywhere]" : ""}`}
      >
        <EventTitle event={entry.event} />
      </span>
      {isWide && !isShort && (
        <span className="truncate opacity-85">
          {formatRange(entry.start, entry.end)}
          {entry.event.location && ` · ${entry.event.location}`}
        </span>
      )}
    </EventChip>
  );
}

/** The mark, on the page that holds its time. */
function MarkPages({
  pages,
  anchor,
  view,
  plan,
  hour,
  scroller,
  onMark,
  onHold,
  onOpen,
}: {
  pages: number[];
  anchor: Date;
  view: "day" | "week";
  plan: Plan;
  hour: { readonly current: number };
  scroller: { readonly current: HTMLElement | null };
  onMark: (range: Range) => void;
  onHold: (isHeld: boolean) => void;
  onOpen: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const page = pagesBetween(anchor, plan.range.start, view);
  if (!pages.includes(page)) return null;
  const days = daysOf(anchor, view, page);
  const locate = (x: number, y: number): Spot => {
    const area = box.current!.getBoundingClientRect();
    const day = Math.floor(((x - area.left) / area.width) * days.length);
    return {
      day: Math.min(days.length - 1, Math.max(0, day)),
      minute: ((y - area.top) / hour.current) * 60,
    };
  };
  return (
    <div
      ref={box}
      className="pointer-events-none absolute inset-y-0 w-full"
      style={lies(page)}
    >
      <PlanMark
        range={plan.range}
        days={days}
        size={size}
        locate={locate}
        scroller={scroller}
        covered={STRIP}
        onRange={onMark}
        onHold={onHold}
        onOpen={onOpen}
      />
    </div>
  );
}
