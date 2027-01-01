import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import type { CalendarSnapshot } from "../lib/api.js";
import type { Range } from "../lib/event-form.js";
import { revealed, SNAP } from "../lib/mark.js";
import {
  addDays,
  addMinutes,
  atMinute,
  bannersOf,
  dateKey,
  entriesBetween,
  formatRange,
  formatTime,
  formatWeekday,
  isSameDay,
  laidOut,
  partOf,
  workingHours,
  type Entry,
} from "../lib/schedule.js";
import { eventHue } from "../lib/private/calendars.js";
import { useNow } from "../lib/use-now.js";
import type { Plan } from "../lib/use-plan.js";
import { useSteady } from "../lib/use-steady.js";
import { EventChip, type OpenEntry } from "./EventChip.js";
import { OffHours } from "./OffHours.js";
import { PlanMark } from "./PlanMark.js";
import { EventTitle } from "./private/EventTitle.js";

const HOUR = 52;
/** What the half-open card covers at the end of the hours. */
const CARD = 288;
const DAY_MINUTES = 1440;
/** A press that moves less than this is a click. */
const DRAG_PX = 5;

const minutesOf = (date: Date) => date.getHours() * 60 + date.getMinutes();
const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));
const snap = (minutes: number) => Math.round(minutes / SNAP) * SNAP;
const px = (minutes: number) => (minutes / 60) * HOUR;
const size = (minutes: number) => `${px(minutes)}px`;

type Drag = {
  kind: "create" | "move" | "resize";
  entry?: Entry;
  startX: number;
  startY: number;
  /** Where the press was: day column and minute. */
  day: number;
  minute: number;
  active: boolean;
  /** The time range that a release would set. */
  from: Date;
  to: Date;
};

export function TimeGrid({
  snapshot,
  days,
  me,
  plan,
  canCreate,
  canEdit,
  onOpen,
  onCreate,
  onMark,
  onOpenPlan,
  onMove,
  onSelectDay,
}: {
  snapshot: CalendarSnapshot;
  days: Date[];
  me: string;
  /** The event that is being planned, whose time is marked. */
  plan: Plan | null;
  canCreate: boolean;
  canEdit: (entry: Entry) => boolean;
  onOpen: OpenEntry;
  /** Marks a time for a new event. */
  onCreate: (start: Date, end: Date, allDay: boolean) => void;
  /** The mark was moved, or made longer or shorter. */
  onMark: (range: Range) => void;
  onOpenPlan: () => void;
  /** Moves an entry to a new range. */
  onMove: (entry: Entry, start: Date, end: Date) => void;
  onSelectDay: (day: Date) => void;
}) {
  const now = useNow();
  const scroller = useRef<HTMLDivElement>(null);
  const columns = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const justDragged = useRef(false);

  const entries = useMemo(
    () =>
      entriesBetween(
        snapshot.events,
        days[0],
        addDays(days[days.length - 1], 1),
      ),
    [snapshot.events, days],
  );
  const spans = bannersOf(entries, days);
  const marked = plan && !plan.form.allDay ? plan : null;
  const markedDays = plan?.form.allDay
    ? days.flatMap((day, index) =>
        day >= plan.range.start && day < plan.range.end ? [index] : [],
      )
    : [];
  // Its row is the first one that is free on all its days.
  let markedLane = 0;
  const isTaken = (lane: number) =>
    spans.some(
      (span) =>
        span.lane === lane &&
        markedDays.some((index) => index >= span.start && index < span.end),
    );
  while (isTaken(markedLane)) markedLane++;
  const lanes = Math.max(markedLane + 1, ...spans.map((span) => span.lane + 1));

  // The view opens on the working day, or a little before now.
  useEffect(() => {
    const hour = Math.min(new Date().getHours() - 1, 8);
    scroller.current?.scrollTo({ top: Math.max(0, hour) * HOUR - 12 });
  }, []);

  // The card comes from below, and what was marked stays in sight.
  const markedId = marked?.id;
  useEffect(() => {
    const [area, grid] = [scroller.current, columns.current];
    if (!marked || !area || !grid) return;
    const day = days.find((shown) => partOf(marked.range, shown));
    const part = day && partOf(marked.range, day);
    if (!part) return;
    const head = grid.offsetTop;
    const top = revealed(
      { top: px(part.start), bottom: px(part.end) },
      {
        top: area.scrollTop,
        height: area.clientHeight - head,
        covered: CARD,
      },
    );
    if (top !== null) area.scrollTo({ top, behavior: "smooth" });
    // Only when it is marked, not while it is moved.
  }, [markedId]);

  function locateAt(x: number, y: number): { day: number; minute: number } {
    const box = columns.current?.getBoundingClientRect();
    if (!box) return { day: 0, minute: 0 };
    const day = clamp(
      Math.floor(((x - box.left) / box.width) * days.length),
      0,
      days.length - 1,
    );
    return {
      day,
      minute: clamp(((y - box.top) / HOUR) * 60, 0, DAY_MINUTES),
    };
  }
  const locate = (event: PointerEvent) =>
    locateAt(event.clientX, event.clientY);

  function begin(event: PointerEvent, kind: Drag["kind"], entry?: Entry) {
    if (event.button !== 0 || event.pointerType === "touch") return;
    const at = locate(event);
    const from = entry?.start ?? atMinute(days[at.day], snap(at.minute));
    setDrag({
      kind,
      entry,
      startX: event.clientX,
      startY: event.clientY,
      day: at.day,
      minute: at.minute,
      active: false,
      from,
      to: entry?.end ?? from,
    });
    columns.current?.setPointerCapture(event.pointerId);
  }

  function track(event: PointerEvent) {
    if (!drag) return;
    const far =
      Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) >
      DRAG_PX;
    if (!drag.active && !far) return;
    const at = locate(event);
    if (drag.kind === "create") {
      const low = Math.floor(Math.min(drag.minute, at.minute) / SNAP) * SNAP;
      const high = Math.ceil(Math.max(drag.minute, at.minute) / SNAP) * SNAP;
      setDrag({
        ...drag,
        active: true,
        from: atMinute(days[drag.day], low),
        to: atMinute(days[drag.day], Math.max(high, low + SNAP)),
      });
      return;
    }
    if (!drag.entry) return;
    const delta = snap(at.minute - drag.minute);
    const { start, end } = drag.entry;
    if (drag.kind === "resize") {
      const to = addMinutes(end, delta);
      setDrag({
        ...drag,
        active: true,
        to: to > addMinutes(start, SNAP) ? to : addMinutes(start, SNAP),
      });
      return;
    }
    const from = addMinutes(addDays(start, at.day - drag.day), delta);
    setDrag({
      ...drag,
      active: true,
      from,
      to: new Date(from.getTime() + end.getTime() - start.getTime()),
    });
  }

  function finish(event: PointerEvent) {
    if (!drag) return;
    setDrag(null);
    if (!drag.active) {
      // The press only clears what is planned (CalendarApp).
      if (plan) return;
      if (drag.kind === "create") {
        const from = atMinute(
          days[drag.day],
          Math.floor(drag.minute / 30) * 30,
        );
        onCreate(
          from,
          addMinutes(from, snapshot.defaultDurationMinutes),
          false,
        );
      } else if (drag.entry) {
        // The capture sends the click to the grid, so the press opens the event here.
        const chip = document
          .elementsFromPoint(event.clientX, event.clientY)
          .find((element) => element.classList.contains("cal-event"));
        onOpen(drag.entry, (chip ?? columns.current!).getBoundingClientRect());
      }
      return;
    }
    justDragged.current = true;
    if (drag.kind === "create" && plan)
      onMark({ start: drag.from, end: drag.to });
    else if (drag.kind === "create") onCreate(drag.from, drag.to, false);
    else if (drag.entry) onMove(drag.entry, drag.from, drag.to);
  }

  const template = {
    gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))`,
  };
  // A letter in the form or a held mark draws the week, but not its days.
  const openEntry = useSteady(onOpen);
  const beginDrag = useSteady(begin);
  /** What is dragged, for the days that it leaves and comes to. */
  const dragOn = (day: Date) => {
    if (!drag?.active) return null;
    const next = addDays(day, 1);
    const isOn = (from: Date, to: Date) => from < next && to > day;
    return isOn(drag.from, drag.to) ||
      (drag.entry && isOn(drag.entry.start, drag.entry.end))
      ? drag
      : null;
  };

  return (
    <div
      ref={scroller}
      data-grid=""
      className="h-full overflow-auto overscroll-contain"
    >
      {/* The room below the hours goes slowly, or the evening would jump. */}
      <div
        className={`${days.length > 1 ? "min-w-[44rem]" : ""} ${plan ? "" : "motion-safe:transition-[padding-bottom] motion-safe:duration-200"}`}
        style={{ paddingBottom: plan ? CARD : 0 }}
      >
        <div className="sticky top-0 z-20 flex border-b border-(--cal-line) bg-(--cal-surface)">
          <div className="w-16 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="grid" style={template}>
              {days.map((day) => {
                const today = isSameDay(day, now);
                return (
                  <div
                    key={dateKey(day)}
                    className="flex flex-col items-center pt-2 pb-1"
                  >
                    <span
                      className={`text-xs ${today ? "font-semibold text-(--cal-accent)" : "text-(--cal-dim)"}`}
                    >
                      {formatWeekday(day)}
                    </span>
                    <button
                      type="button"
                      onClick={() => onSelectDay(day)}
                      aria-current={today ? "date" : undefined}
                      className={`mt-0.5 grid size-11 place-items-center rounded-full text-2xl tabular-nums ${today ? "bg-(--cal-accent) font-medium text-(--cal-on-accent)" : "hover:bg-(--cal-hover)"}`}
                    >
                      {day.getDate()}
                    </button>
                  </div>
                );
              })}
            </div>
            <div
              className="relative grid min-h-6 auto-rows-[1.375rem] gap-y-0.5 pb-1"
              style={template}
            >
              {days.map((day, index) => (
                <div
                  key={dateKey(day)}
                  onClick={() =>
                    canCreate && onCreate(day, addDays(day, 1), true)
                  }
                  style={{
                    gridColumn: index + 1,
                    gridRow: `1 / span ${lanes}`,
                  }}
                  className="-mb-1 border-l border-(--cal-line)"
                />
              ))}
              {markedDays.length > 0 && (
                <button
                  type="button"
                  data-mark=""
                  aria-label="Planned for the whole day. Open the form"
                  onClick={onOpenPlan}
                  className="z-10 mr-1.5 ml-0.5 min-h-5 truncate rounded-md border-2 border-(--cal-accent) bg-(--cal-surface) px-1.5 text-left text-xs leading-4 font-medium"
                  style={{
                    gridColumn: `${markedDays[0] + 1} / ${markedDays[markedDays.length - 1] + 2}`,
                    gridRow: markedLane + 1,
                  }}
                >
                  {plan?.form.title || "All day"}
                </button>
              )}
              {spans.map((span) => (
                <EventChip
                  key={span.entry.key}
                  entry={span.entry}
                  me={me}
                  onOpen={onOpen}
                  style={{
                    gridColumn: `${span.start + 1} / ${span.end + 1}`,
                    gridRow: span.lane + 1,
                  }}
                  className="mr-1.5 ml-0.5 truncate rounded-md px-2 font-medium"
                >
                  <EventTitle event={span.entry.event} />
                </EventChip>
              ))}
            </div>
          </div>
        </div>

        <div className="flex">
          <div className="relative w-16 shrink-0" style={{ height: HOUR * 24 }}>
            {Array.from({ length: 23 }, (_, index) => (
              <span
                key={index}
                className="absolute right-2 -translate-y-1/2 text-[11px] whitespace-nowrap text-(--cal-dim) tabular-nums"
                style={{ top: HOUR * (index + 1) }}
              >
                {formatTime(new Date(2000, 0, 1, index + 1))}
              </span>
            ))}
          </div>
          <div
            ref={columns}
            className={`relative isolate grid min-w-0 flex-1 ${drag?.active ? "cursor-grabbing select-none" : ""}`}
            style={{ ...template, height: HOUR * 24 }}
            onPointerDown={(event) => canCreate && begin(event, "create")}
            onPointerMove={track}
            onPointerUp={finish}
            onPointerCancel={() => setDrag(null)}
            onClick={(event) => {
              // Touch has no drag here, so a tap creates.
              if (justDragged.current) {
                justDragged.current = false;
                return;
              }
              const native = event.nativeEvent;
              if (
                !canCreate ||
                !("pointerType" in native) ||
                native.pointerType !== "touch"
              )
                return;
              const box = event.currentTarget.getBoundingClientRect();
              const day = Math.floor(
                ((event.clientX - box.left) / box.width) * days.length,
              );
              const half =
                Math.floor((event.clientY - box.top) / (HOUR / 2)) * 30;
              const from = atMinute(days[day], half);
              onCreate(
                from,
                addMinutes(from, snapshot.defaultDurationMinutes),
                false,
              );
            }}
          >
            {days.map((day) => (
              <DayColumn
                key={dateKey(day)}
                day={day}
                now={now}
                snapshot={snapshot}
                entries={entries}
                me={me}
                drag={dragOn(day)}
                canEdit={canEdit}
                onOpen={openEntry}
                onBegin={beginDrag}
              />
            ))}
            {marked && (
              <PlanMark
                range={marked.range}
                days={days}
                size={size}
                locate={locateAt}
                scroller={scroller}
                covered={CARD}
                onRange={onMark}
                onOpen={onOpenPlan}
              >
                <span
                  className={
                    marked.range.end < addMinutes(marked.range.start, 45)
                      ? "block truncate"
                      : "[overflow-wrap:anywhere]"
                  }
                >
                  {marked.form.title ||
                    formatRange(marked.range.start, marked.range.end)}
                </span>
              </PlanMark>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

const DayColumn = memo(function DayColumn({
  day,
  now,
  snapshot,
  entries,
  me,
  drag,
  canEdit,
  onOpen,
  onBegin,
}: {
  day: Date;
  now: Date;
  snapshot: CalendarSnapshot;
  entries: Entry[];
  me: string;
  /** Only while it concerns this day. */
  drag: Drag | null;
  canEdit: (entry: Entry) => boolean;
  onOpen: OpenEntry;
  onBegin: (event: PointerEvent, kind: Drag["kind"], entry?: Entry) => void;
}) {
  const next = addDays(day, 1);
  const parts = laidOut(entries, day);
  const ghost = drag?.active && drag.from < next && drag.to > day ? drag : null;

  return (
    <div
      className="relative border-l border-(--cal-line)"
      style={{
        backgroundImage: `linear-gradient(to bottom, var(--cal-line) 1px, transparent 1px)`,
        backgroundSize: `100% ${HOUR}px`,
      }}
    >
      {snapshot.availability.length > 0 && (
        <OffHours hours={workingHours(snapshot, day)} size={size} />
      )}
      {parts.map((part) => {
        const { entry, column, columns } = part;
        const height = Math.max(22, px(part.end - part.start) - 2);
        const editable = canEdit(entry);
        const short = height < 40;
        // The title's second line and the time just fit into an hour.
        const look = short
          ? "flex items-center gap-1.5 py-0"
          : height < 56
            ? "flex flex-col pt-0.5 leading-[15px]!"
            : "flex flex-col py-1";
        const lines = height < 47 ? "line-clamp-1" : "line-clamp-2";
        return (
          <EventChip
            key={entry.key}
            entry={entry}
            me={me}
            onOpen={onOpen}
            onPointerDown={(event) => {
              event.stopPropagation();
              if (editable) onBegin(event, "move", entry);
            }}
            className={`absolute rounded-lg px-2 ${look} ${drag?.active && drag.entry?.key === entry.key ? "opacity-40" : ""} ${entry.end < now ? "saturate-50" : ""}`}
            style={{
              top: px(part.start) + 1,
              height,
              left: `calc(${(column / columns) * 100}% + 1px)`,
              width: `calc(${100 / columns}% - 6px)`,
            }}
          >
            <span className={`font-semibold ${short ? "truncate" : lines}`}>
              <EventTitle event={entry.event} />
            </span>
            <span className="truncate opacity-85">
              {short
                ? formatTime(entry.start)
                : formatRange(entry.start, entry.end)}
            </span>
            {!short && height > 62 && entry.event.location && (
              <span className="truncate opacity-85">
                {entry.event.location}
              </span>
            )}
            {editable && entry.end <= next && (
              <span
                className="absolute inset-x-0 bottom-0 h-1.5 cursor-ns-resize"
                onPointerDown={(event) => {
                  event.stopPropagation();
                  onBegin(event, "resize", entry);
                }}
              />
            )}
          </EventChip>
        );
      })}
      {ghost && (
        <div
          data-hue={ghost.entry ? eventHue(ghost.entry.event) : ""}
          className="pointer-events-none absolute inset-x-0.5 z-10 rounded-lg bg-(--hue) px-2 py-1 text-xs font-medium text-(--hue-ink) shadow-(--cal-shadow)"
          style={{
            top: px(ghost.from < day ? 0 : minutesOf(ghost.from)),
            height: px(
              (ghost.to >= next ? DAY_MINUTES : minutesOf(ghost.to)) -
                (ghost.from < day ? 0 : minutesOf(ghost.from)),
            ),
          }}
        >
          {formatRange(ghost.from, ghost.to)}
        </div>
      )}
      {isSameDay(day, now) && (
        <div
          className="pointer-events-none absolute inset-x-0 z-10 h-0.5 bg-(--cal-now)"
          style={{ top: px(minutesOf(now)) - 1 }}
        >
          <span className="absolute top-1/2 -left-1.5 size-3 -translate-y-1/2 rounded-full bg-(--cal-now)" />
        </div>
      )}
    </div>
  );
});
