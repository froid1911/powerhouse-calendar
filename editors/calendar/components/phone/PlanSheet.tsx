import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type Ref,
} from "react";
import type { CalendarSnapshot } from "../../lib/api.js";
import { onPressMovingField } from "../../lib/phone/keyboard.js";
import { useLast, useLeaving } from "../../lib/phone/leaving.js";
import { landingStage, type Stage } from "../../lib/phone/sheet.js";
import { speedometer, wayOf } from "../../lib/phone/touch.js";
import { entryWhen, formatShortDay } from "../../lib/schedule.js";
import type { Planning } from "../../lib/use-plan.js";
import { EventFields } from "../EventFields.js";
import { PlanAsk, PlanSummary } from "../PlanCard.js";
import { Button, IconButton, Notice } from "../ui.js";

/** What of the sheet shows, as in calendar.css, without the screen's edge. */
export const STRIP = 56;
export const CARD = 256;

export type Sheet = { focusTitle: () => void };

/**
 * What is planned, on a phone: half open from below, a strip while its time is
 * moved, and over the whole screen. A finger pulls it from one to another.
 */
export function PlanSheet({
  planning,
  snapshot,
  me,
  live,
  isHeld,
  isCovered,
  ref,
}: {
  planning: Planning;
  snapshot: CalendarSnapshot;
  me: string;
  live: boolean;
  /** The mark in the calendar is being moved. */
  isHeld: boolean;
  /** The sidebar lies over it. */
  isCovered: boolean;
  ref: Ref<Sheet>;
}) {
  const { plan: current, change, open, shrink, close } = planning;
  const phase = useLeaving(current !== null, 240);
  const plan = useLast(current);
  const [low, setLow] = useState<number | null>(null);
  const panel = useRef<HTMLFormElement>(null);
  const fields = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => ({
    focusTitle: () => title.current?.focus({ preventScroll: true }),
  }));

  const stage: Stage | null =
    !current || !plan
      ? null
      : isHeld
        ? "strip"
        : plan.isFull
          ? "full"
          : low === plan.id && !plan.isAsking
            ? "strip"
            : "card";

  // A new event that opens in full is written at once.
  const startsFull =
    current?.isFull && !current.event && phase === "open" ? current.id : null;
  const greeted = useRef<number | null>(null);
  useEffect(() => {
    if (current && greeted.current !== current.id) {
      greeted.current = current.id;
      if (startsFull !== null) title.current?.focus({ preventScroll: true });
    }
  }, [current, startsFull]);

  const act = useRef({ stage, land: (_: Stage | "gone") => undefined as void });
  useEffect(() => {
    act.current = {
      stage,
      land(next) {
        if (next === "gone") return close();
        setLow(next === "strip" && plan ? plan.id : null);
        if (next === "full") open();
        else if (plan?.isFull) shrink();
      },
    };
  });

  const isThere = phase !== null && plan !== null;
  useEffect(() => {
    const sheet = panel.current;
    if (!isThere || !sheet) return;
    let from: { x: number; y: number } | null = null;
    /** Where the sheet was, once the finger pulls it. */
    let held: number | null = null;
    const pace = speedometer();
    const top = () =>
      new DOMMatrixReadOnly(getComputedStyle(sheet).transform).m42;
    const height = () => sheet.offsetHeight;
    const left = new AbortController();
    const { signal } = left;

    sheet.addEventListener(
      "touchstart",
      ({ touches, target }) => {
        held = null;
        pace.reset();
        const [touch] = Array.from(touches);
        const isOwn = (target as Element).closest("select, textarea");
        from =
          touches.length === 1 && !isOwn
            ? { x: touch.clientX, y: touch.clientY }
            : null;
      },
      { signal, passive: true },
    );
    sheet.addEventListener(
      "touchmove",
      (event) => {
        if (!from) return;
        const [touch] = Array.from(event.touches);
        const dy = touch.clientY - from.y;
        if (held === null) {
          const way = wayOf(touch.clientX - from.x, dy);
          if (way === "side") from = null;
          if (way !== "up") return;
          const scrolls =
            act.current.stage === "full" &&
            fields.current?.contains(event.target as Node) &&
            (dy < 0 || fields.current.scrollTop > 0);
          if (scrolls) {
            from = null;
            return;
          }
          held = top() - dy;
          if (document.activeElement instanceof HTMLInputElement)
            document.activeElement.blur();
        }
        if (event.cancelable) event.preventDefault();
        const y = Math.max(0, Math.min(height(), held + dy));
        pace.add(y, event.timeStamp);
        sheet.style.transition = "none";
        sheet.style.transform = `translateY(${y}px)`;
        const open = 1 - y / (height() - CARD);
        sheet.style.setProperty("--open", String(Math.max(0, open)));
      },
      { signal, passive: false },
    );
    const end = (event: TouchEvent) => {
      if (held !== null) {
        const y = top();
        const speed =
          event.type === "touchcancel" ? 0 : pace.speed(event.timeStamp);
        for (const name of ["transition", "transform", "--open"])
          sheet.style.removeProperty(name);
        act.current.land(landingStage(y, speed, height(), CARD, STRIP));
      }
      from = held = null;
    };
    sheet.addEventListener("touchend", end, { signal });
    sheet.addEventListener("touchcancel", end, { signal });
    return () => left.abort();
  }, [isThere]);

  if (!phase || !plan) return null;
  const { form, event } = plan;
  const isFull = stage === "full";
  function openAndWrite() {
    open();
    title.current?.focus({ preventScroll: true });
  }
  return (
    <form
      ref={panel}
      role="dialog"
      aria-label={event ? "Edit event" : "New event"}
      aria-modal={isFull || undefined}
      data-stage={stage ?? undefined}
      inert={stage === null || isCovered}
      // The browser would point at a field that the half-open card hides.
      noValidate
      onSubmit={(submitted) => {
        submitted.preventDefault();
        void planning.save();
      }}
      onKeyDown={(pressed) => {
        if (pressed.key === "Escape") close();
      }}
      className="cal-sheet absolute inset-0 z-40 flex flex-col rounded-t-2xl bg-(--cal-raised) shadow-(--cal-shadow)"
    >
      <button
        type="button"
        aria-label={isFull ? "Make it smaller" : "Open the whole form"}
        onClick={() => {
          setLow(null);
          if (isFull) shrink();
          else open();
        }}
        className="cal-head grid h-5 w-full shrink-0 place-items-center"
      >
        <span className="h-1 w-9 rounded-full bg-(--cal-dim)/50" />
      </button>
      <p
        aria-hidden="true"
        onClick={() => setLow(null)}
        className="cal-strip absolute inset-x-0 top-4 flex h-9 items-center justify-center gap-2 px-6 text-sm"
      >
        {form.title && (
          <span className="truncate text-(--cal-dim)">{form.title}</span>
        )}
        <span className="shrink-0 font-medium tabular-nums">
          {entryWhen({ ...plan.range, allDay: form.allDay }, formatShortDay)}
        </span>
      </p>
      <div
        inert={stage === "strip"}
        className="cal-sheet-body flex min-h-0 flex-1 flex-col"
      >
        <div className="flex h-11 shrink-0 items-center gap-2 px-2 pr-3">
          {plan.isAsking ? (
            <PlanAsk planning={planning} />
          ) : (
            <>
              <IconButton
                icon="close"
                label="Close"
                className="mr-auto size-11"
                onClick={close}
              />
              <Button
                type="submit"
                variant="primary"
                className="h-9"
                disabled={plan.isSaving || plan.isMakingRoom}
              >
                {plan.isSaving ? "Saving…" : "Save"}
              </Button>
            </>
          )}
        </div>
        <input
          ref={title}
          aria-label="Title"
          placeholder="Add a title"
          enterKeyHint="done"
          maxLength={160}
          value={form.title}
          onMouseDown={(pressed) => {
            if (!isFull) onPressMovingField(pressed, openAndWrite);
          }}
          onFocus={() => {
            if (!isFull) open();
          }}
          onKeyDown={(pressed) => {
            if (pressed.key !== "Enter" || pressed.nativeEvent.isComposing)
              return;
            pressed.preventDefault();
            pressed.currentTarget.blur();
          }}
          onChange={(typed) => change({ ...form, title: typed.target.value })}
          className="h-11 w-full shrink-0 bg-transparent pr-4 pl-14 text-xl text-(--cal-ink) placeholder:text-(--cal-dim) focus:outline-none!"
        />
        <div className="relative min-h-0 flex-1">
          <div inert={isFull} className="cal-sheet-short absolute inset-x-1">
            <PlanSummary
              planning={planning}
              plan={plan}
              me={me}
              onOpen={openAndWrite}
            />
          </div>
          <div
            ref={fields}
            inert={!isFull}
            className="cal-sheet-long absolute inset-0 space-y-5 overflow-y-auto overscroll-contain px-4 pt-3 pb-[calc(2rem+env(safe-area-inset-bottom))]"
          >
            {plan.problem && <Notice>{plan.problem}</Notice>}
            {event?.recurrence && (
              <p className="text-sm text-(--cal-dim)">
                Changes apply to every repeat of this event.
              </p>
            )}
            <EventFields
              planning={planning}
              plan={plan}
              snapshot={snapshot}
              me={me}
              live={live}
            />
          </div>
        </div>
      </div>
    </form>
  );
}
