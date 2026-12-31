import {
  useEffect,
  useRef,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { edgeSpeed, moved, type Hold, type Spot } from "../lib/mark.js";
import { formatRange, partOf } from "../lib/schedule.js";
import type { Range } from "../lib/event-form.js";

/** A press that moves less than this is a click. */
const DRAG_PX = 5;

type Held = {
  hold: Hold;
  x: number;
  y: number;
  spot: Spot;
  range: Range;
  isMoving: boolean;
};

/**
 * The marked time, over the days of a grid: held, it moves; its two dots make
 * it longer or shorter; a press opens the form.
 */
export function PlanMark({
  range,
  days,
  size,
  locate,
  scroller,
  covered = 0,
  onRange,
  onHold,
  onOpen,
  children,
}: {
  range: Range;
  days: Date[];
  /** The height of so many minutes, for CSS. */
  size: (minutes: number) => string;
  /** The place under a point of the window. */
  locate: (x: number, y: number) => Spot;
  scroller: RefObject<HTMLElement | null>;
  /** How much of the hours the card covers. */
  covered?: number;
  onRange: (range: Range) => void;
  onHold?: (isHeld: boolean) => void;
  onOpen: () => void;
  children?: ReactNode;
}) {
  const held = useRef<Held | null>(null);
  const wasMoved = useRef(false);
  const frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  function follow() {
    const now = held.current;
    if (!now?.isMoving) return;
    const next = moved(now.hold, now.range, now.spot, locate(now.x, now.y));
    if (
      next.start.getTime() !== range.start.getTime() ||
      next.end.getTime() !== range.end.getTime()
    )
      onRange(next);
  }
  // Held near the edge the hours go on, and the mark with them.
  const followed = useRef(follow);
  useEffect(() => {
    followed.current = follow;
  });
  function glide() {
    const area = scroller.current;
    const now = held.current;
    if (!area || !now?.isMoving) return;
    const box = area.getBoundingClientRect();
    const speed = edgeSpeed(now.y, box.top, box.bottom - covered);
    if (speed) {
      area.scrollTop += speed;
      followed.current();
    }
    frame.current = requestAnimationFrame(glide);
  }

  function begin(event: PointerEvent<HTMLElement>, hold: Hold) {
    if (event.button !== 0) return;
    event.stopPropagation();
    held.current = {
      hold,
      x: event.clientX,
      y: event.clientY,
      spot: locate(event.clientX, event.clientY),
      range,
      isMoving: false,
    };
    wasMoved.current = false;
    event.currentTarget
      .closest("[data-mark]")
      ?.setPointerCapture(event.pointerId);
  }
  function track(event: PointerEvent) {
    const now = held.current;
    if (!now) return;
    const far =
      Math.hypot(event.clientX - now.x, event.clientY - now.y) > DRAG_PX;
    if (!now.isMoving && !far) return;
    if (!now.isMoving) {
      now.isMoving = true;
      wasMoved.current = true;
      onHold?.(true);
      frame.current = requestAnimationFrame(glide);
    }
    now.x = event.clientX;
    now.y = event.clientY;
    follow();
  }
  function release() {
    cancelAnimationFrame(frame.current);
    if (held.current?.isMoving) onHold?.(false);
    held.current = null;
  }

  // Over midnight it has a part in each of its days.
  const parts = days.flatMap((day, index) => {
    const part = partOf(range, day);
    return part ? [{ ...part, index }] : [];
  });
  if (parts.length === 0) return null;
  // They reach outwards, so that the middle of a short time still moves it.
  const dot = (hold: Hold, place: string) => (
    <span
      onPointerDown={(event) => begin(event, hold)}
      className={`absolute flex h-7 w-8 cursor-ns-resize touch-none justify-center ${place}`}
    >
      <span className="size-2.5 rounded-full bg-(--cal-accent) ring-2 ring-(--cal-surface)" />
    </span>
  );
  return (
    <div
      data-mark=""
      className="pointer-events-none absolute inset-0 z-10 select-none"
      onPointerMove={track}
      onPointerUp={release}
      onPointerCancel={release}
      onClick={(event) => {
        event.stopPropagation();
        if (wasMoved.current) wasMoved.current = false;
        else onOpen();
      }}
    >
      {parts.map((part, at) => (
        <div
          key={at}
          className="pointer-events-auto absolute touch-none"
          style={{
            top: size(part.start),
            height: size(part.end - part.start),
            minHeight: 14,
            left: `${(part.index / days.length) * 100}%`,
            width: `${100 / days.length}%`,
          }}
        >
          <button
            type="button"
            aria-label={`Planned: ${formatRange(range.start, range.end)}. Open the form`}
            onPointerDown={(event) => begin(event, "move")}
            className="absolute inset-0 flex cursor-grab touch-none items-start overflow-hidden rounded-md border-2 border-(--cal-accent) bg-[color-mix(in_oklab,var(--cal-accent)_15%,var(--cal-surface))] px-1.5 pt-0.5 text-left text-xs leading-4 font-medium text-(--cal-ink)"
          >
            {children}
          </button>
          {at === 0 && dot("start", "-top-5.5 left-0 items-end pb-px")}
          {at === parts.length - 1 &&
            dot("end", "right-0 -bottom-5.5 items-start pt-px")}
        </div>
      ))}
    </div>
  );
}
