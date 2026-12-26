import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { overlapColumns } from "../../../lib/layout.js";
import type { CalendarSnapshot } from "../lib/api.js";
import {
  addDays,
  addMinutes,
  dateKey,
  entriesBetween,
  formatRange,
  formatTime,
  formatWeekday,
  isBanner,
  isSameDay,
  startOfDay,
  workingHours,
  type Entry,
} from "../lib/schedule.js";
import { useNow } from "../lib/use-now.js";
import { EventChip, type OpenEntry } from "./EventChip.js";

const HOUR = 52;
const SNAP = 15;
const DAY_MINUTES = 1440;
/** A press that moves less than this is a click. */
const DRAG_PX = 5;

const minutesOf = (date: Date) => date.getHours() * 60 + date.getMinutes();
const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));
const snap = (minutes: number) => Math.round(minutes / SNAP) * SNAP;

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
  canCreate,
  canEdit,
  onOpen,
  onCreate,
  onMove,
  onSelectDay,
}: {
  snapshot: CalendarSnapshot;
  days: Date[];
  me: string;
  canCreate: boolean;
  canEdit: (entry: Entry) => boolean;
  onOpen: OpenEntry;
  onCreate: (start: Date, end: Date, allDay: boolean) => void;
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
  // Each banner spans its days, in the first row that is free on all of them.
  const banners = entries.filter(isBanner).map((entry) => ({
    entry,
    start: Math.max(
      0,
      days.findIndex((day) => addDays(day, 1) > entry.start),
    ),
    end: days.filter((day) => day < entry.end).length,
  }));
  const slots = overlapColumns(banners);
  const spans = banners.map((banner, index) => ({
    ...banner,
    lane: slots[index].column,
  }));
  const lanes = Math.max(1, ...slots.map((slot) => slot.column + 1));
  const timed = entries.filter((entry) => !isBanner(entry));

  // The view opens on the working day, or a little before now.
  useEffect(() => {
    const hour = Math.min(new Date().getHours() - 1, 8);
    scroller.current?.scrollTo({ top: Math.max(0, hour) * HOUR - 12 });
  }, []);

  function locate(event: PointerEvent): { day: number; minute: number } {
    const box = columns.current?.getBoundingClientRect();
    if (!box) return { day: 0, minute: 0 };
    const day = clamp(
      Math.floor(((event.clientX - box.left) / box.width) * days.length),
      0,
      days.length - 1,
    );
    return {
      day,
      minute: clamp(((event.clientY - box.top) / HOUR) * 60, 0, DAY_MINUTES),
    };
  }

  function begin(event: PointerEvent, kind: Drag["kind"], entry?: Entry) {
    if (event.button !== 0 || event.pointerType === "touch") return;
    const at = locate(event);
    const from =
      entry?.start ?? addMinutes(startOfDay(days[at.day]), snap(at.minute));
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
    const midnight = startOfDay(days[drag.day]);
    if (drag.kind === "create") {
      const low = Math.floor(Math.min(drag.minute, at.minute) / SNAP) * SNAP;
      const high = Math.ceil(Math.max(drag.minute, at.minute) / SNAP) * SNAP;
      setDrag({
        ...drag,
        active: true,
        from: addMinutes(midnight, low),
        to: addMinutes(midnight, Math.max(high, low + SNAP)),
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
      if (drag.kind === "create") {
        const from = addMinutes(
          startOfDay(days[drag.day]),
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
    if (drag.kind === "create") onCreate(drag.from, drag.to, false);
    else if (drag.entry) onMove(drag.entry, drag.from, drag.to);
  }

  const template = {
    gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))`,
  };

  return (
    <div ref={scroller} className="h-full overflow-auto overscroll-contain">
      <div className={days.length > 1 ? "min-w-[44rem]" : ""}>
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
                  {span.entry.event.title}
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
            className={`relative grid min-w-0 flex-1 ${drag?.active ? "cursor-grabbing select-none" : ""}`}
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
              const from = addMinutes(startOfDay(days[day]), half);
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
                hours={
                  snapshot.availability.length > 0
                    ? workingHours(snapshot, day)
                    : null
                }
                entries={timed}
                me={me}
                drag={drag}
                canEdit={canEdit}
                onOpen={onOpen}
                onBegin={begin}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function DayColumn({
  day,
  now,
  hours,
  entries,
  me,
  drag,
  canEdit,
  onOpen,
  onBegin,
}: {
  day: Date;
  now: Date;
  hours: Array<{ start: number; end: number }> | null;
  entries: Entry[];
  me: string;
  drag: Drag | null;
  canEdit: (entry: Entry) => boolean;
  onOpen: OpenEntry;
  onBegin: (event: PointerEvent, kind: Drag["kind"], entry?: Entry) => void;
}) {
  const next = addDays(day, 1);
  // An event over midnight shows its part in each day.
  const parts = entries
    .filter((entry) => entry.start < next && entry.end > day)
    .map((entry) => ({
      entry,
      start: entry.start < day ? 0 : minutesOf(entry.start),
      end: entry.end >= next ? DAY_MINUTES : minutesOf(entry.end),
    }));
  // A short event still takes the height of one line.
  const slots = overlapColumns(
    parts.map((part) => ({
      start: part.start,
      end: Math.max(part.end, part.start + 25),
    })),
  );
  const ghost = drag?.active && drag.from < next && drag.to > day ? drag : null;
  const px = (minutes: number) => (minutes / 60) * HOUR;

  return (
    <div
      className="relative border-l border-(--cal-line)"
      style={{
        backgroundImage: `linear-gradient(to bottom, var(--cal-line) 1px, transparent 1px)`,
        backgroundSize: `100% ${HOUR}px`,
      }}
    >
      {hours && <OffHours hours={hours} px={px} />}
      {parts.map((part, index) => {
        const { entry } = part;
        const { column, columns } = slots[index];
        const height = Math.max(22, px(part.end - part.start) - 2);
        const editable = canEdit(entry);
        const short = height < 40;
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
            className={`absolute rounded-lg px-2 ${short ? "flex items-center gap-1.5 py-0" : "flex flex-col py-1"} ${drag?.active && drag.entry?.key === entry.key ? "opacity-40" : ""} ${entry.end < now ? "saturate-50" : ""}`}
            style={{
              top: px(part.start) + 1,
              height,
              left: `calc(${(column / columns) * 100}% + 1px)`,
              width: `calc(${100 / columns}% - 6px)`,
            }}
          >
            <span
              className={`font-semibold ${short ? "truncate" : "line-clamp-2"}`}
            >
              {entry.event.title}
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
          data-hue={ghost.entry?.event.color ?? ""}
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
}

function OffHours({
  hours,
  px,
}: {
  hours: Array<{ start: number; end: number }>;
  px: (minutes: number) => number;
}) {
  const gaps: Array<{ start: number; end: number }> = [];
  let from = 0;
  for (const range of [...hours].sort((a, b) => a.start - b.start)) {
    if (range.start > from)
      gaps.push({ start: from, end: Math.min(range.start, DAY_MINUTES) });
    from = Math.max(from, range.end);
  }
  if (from < DAY_MINUTES) gaps.push({ start: from, end: DAY_MINUTES });
  return gaps.map((gap) => (
    <div
      key={gap.start}
      className="pointer-events-none absolute inset-x-0 bg-(--cal-off)"
      style={{ top: px(gap.start), height: px(gap.end - gap.start) }}
    />
  ));
}
