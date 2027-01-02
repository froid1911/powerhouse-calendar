import { useRef, useState, type ReactNode } from "react";
import type { CalendarSnapshot } from "../../lib/api.js";
import { useBack } from "../../lib/phone/back.js";
import { useRoomForKeyboard } from "../../lib/phone/keyboard.js";
import { useLeaving, useStanding } from "../../lib/phone/leaving.js";
import {
  useBarRoom,
  useClearEdge,
  usePageMark,
} from "../../lib/phone/page-mark.js";
import { useSwipe } from "../../lib/phone/use-swipe.js";
import {
  formatDay,
  formatMonth,
  monthTitle,
  shiftDate,
  startOfDay,
  weekDays,
  type Entry,
  type ScheduleView,
} from "../../lib/schedule.js";
import type { Planning } from "../../lib/use-plan.js";
import { Agenda } from "../Agenda.js";
import type { OpenEntry } from "../EventChip.js";
import { Icon } from "../icons.js";
import { Button, IconButton } from "../ui.js";
import { PhoneDatePicker } from "./PhoneDatePicker.js";
import { PhoneHours } from "./PhoneHours.js";
import { PhoneMonth } from "./PhoneMonth.js";
import { PhoneSidebar } from "./PhoneSidebar.js";
import { CARD, PlanSheet, type Sheet } from "./PlanSheet.js";

/**
 * The calendar on a phone. It has the whole screen; all else comes from an
 * edge and goes back there: the sidebar with Connect's apps from the left,
 * what is planned from below.
 */
export function PhoneCalendar({
  snapshot,
  everything,
  view,
  date,
  me,
  live,
  planning,
  canCreate,
  mayShare,
  calendars,
  startingCall,
  call,
  notice,
  guard,
  onView,
  onDate,
  onSelectDay,
  onOpen,
  onPick,
  onCreate,
  onInvite,
  onMeetNow,
  onJoin,
  onSettings,
}: {
  snapshot: CalendarSnapshot;
  /** With the calendars that are switched off: people are busy all the same. */
  everything: CalendarSnapshot;
  view: ScheduleView;
  date: Date;
  me: string;
  live: boolean;
  planning: Planning;
  canCreate: boolean;
  /** Whether others may be in it: for calls, and for events with people. */
  mayShare: boolean;
  /** Of the sidebar: which calendars show. */
  calendars: ReactNode;
  startingCall: boolean;
  /** Leads back to a call that goes on. */
  call: ReactNode;
  /** Above the calendar, for who isn't in it. */
  notice: ReactNode;
  /** With something planned, a press on the calendar only clears it. */
  guard: object;
  onView: (view: ScheduleView) => void;
  onDate: (date: Date) => void;
  onSelectDay: (day: Date) => void;
  onOpen: OpenEntry;
  onPick: (start: Date, end: Date, allDay: boolean) => void;
  onCreate: () => void;
  onInvite: (memberId: string) => void;
  onMeetNow: () => void;
  onJoin: (entry: Entry) => void;
  onSettings: () => void;
}) {
  const [sidebar, setSidebar] = useState(false);
  const [picking, setPicking] = useState(false);
  const [isHeld, setHeld] = useState(false);
  const [nowTurn, setNowTurn] = useState(0);
  const sheet = useRef<Sheet>(null);
  const { plan } = planning;

  // Connect's bar of apps leaves with the sidebar, not before it.
  const nav = useLeaving(sidebar);
  usePageMark("data-cal-full", true);
  usePageMark("data-cal-nav", nav !== null);
  usePageMark("data-cal-nav-leaving", nav === "leaving");
  useBarRoom(nav !== null);
  useClearEdge();
  useRoomForKeyboard(true);
  const { behind, standing } = useStanding(nav);
  useBack(standing > 0, () => setSidebar(false), standing);
  useBack(picking, () => setPicking(false));
  useBack(plan !== null, planning.close, plan?.asked);

  const agenda = useSwipe((to) => {
    if (to === "right") setSidebar(true);
  });
  const openSidebar = () => {
    setPicking(false);
    setSidebar(true);
  };
  const leaving =
    <Args extends unknown[]>(act: (...args: Args) => void) =>
    (...args: Args) => {
      setSidebar(false);
      act(...args);
    };
  const titleDay = view === "week" ? weekDays(date)[0] : date;
  const step = (by: number) => () => onDate(shiftDate(date, view, by));

  return (
    <>
      <div
        inert={behind}
        className="flex min-h-0 flex-1 flex-col bg-(--cal-surface) pb-[env(safe-area-inset-bottom)]"
      >
        <header className="cal-head flex h-13 shrink-0 items-center gap-1 px-1.5">
          <IconButton
            icon="menu"
            label="Show the sidebar"
            className="size-11"
            onClick={openSidebar}
          />
          <button
            type="button"
            aria-expanded={picking}
            onClick={() => setPicking(!picking)}
            className="flex h-11 min-w-0 items-center gap-1 rounded-lg px-1.5 text-xl font-medium"
          >
            <h1 aria-live="polite" className="truncate">
              <span aria-hidden="true">{monthTitle(titleDay)}</span>
              <span className="sr-only">
                {view === "week"
                  ? `Week of ${formatDay(titleDay)}`
                  : view === "month"
                    ? formatMonth(date)
                    : formatDay(date)}
              </span>
            </h1>
            <Icon
              name="down"
              className={`text-base text-(--cal-dim) transition-transform ${picking ? "rotate-180" : ""}`}
            />
          </button>
          {/* A finger swipes; a mouse and a screen reader need buttons. */}
          <div className="flex pointer-coarse:sr-only">
            <IconButton icon="left" label="Earlier" onClick={step(-1)} />
            <IconButton icon="right" label="Later" onClick={step(1)} />
          </div>
          <div className="ml-auto flex min-w-0 items-center gap-1">
            {call}
            <button
              type="button"
              aria-label="Today"
              title="Today"
              onClick={() => {
                setPicking(false);
                onDate(startOfDay(new Date()));
                setNowTurn(nowTurn + 1);
              }}
              className="grid size-11 shrink-0 place-items-center"
            >
              <span className="grid size-6 place-items-center rounded-md border-[1.5px] border-(--cal-dim) text-[11px] font-semibold text-(--cal-ink) tabular-nums">
                {new Date().getDate()}
              </span>
            </button>
          </div>
        </header>
        {notice}
        <main {...guard} className="relative min-h-0 flex-1 overflow-hidden">
          {(view === "day" || view === "week") && (
            <PhoneHours
              key={view}
              snapshot={snapshot}
              view={view}
              date={date}
              me={me}
              plan={plan}
              covered={plan ? CARD : 0}
              nowTurn={nowTurn}
              onDate={onDate}
              onSidebar={openSidebar}
              onOpen={onOpen}
              onPick={onPick}
              onMark={planning.mark}
              onHold={setHeld}
              onOpenPlan={() => {
                planning.open();
                sheet.current?.focusTitle();
              }}
              onSelectDay={onSelectDay}
            />
          )}
          {view === "month" && (
            <PhoneMonth
              snapshot={snapshot}
              date={date}
              me={me}
              onDate={onDate}
              onSidebar={openSidebar}
              onOpen={onOpen}
              onSelectDay={onSelectDay}
            />
          )}
          {view === "agenda" && (
            <div ref={agenda} className="h-full touch-pan-y">
              <Agenda
                snapshot={snapshot}
                date={date}
                onOpen={onOpen}
                onJoin={onJoin}
              />
            </div>
          )}
          {picking && (
            <>
              <button
                type="button"
                aria-label="Close"
                className="absolute inset-0 z-20"
                onClick={() => setPicking(false)}
              />
              <PhoneDatePicker
                date={date}
                onDate={(day) => {
                  setPicking(false);
                  onDate(startOfDay(day));
                }}
              />
            </>
          )}
        </main>
        {canCreate && (
          <Button
            variant="soft"
            aria-label="New event"
            title="New event"
            inert={plan !== null}
            onClick={onCreate}
            className={`absolute right-4 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-10 size-14 rounded-2xl! px-0! shadow-(--cal-shadow) ${plan ? "scale-50 opacity-0" : ""}`}
          >
            <Icon name="plus" className="text-2xl" />
          </Button>
        )}
      </div>
      {/* In a place of its own, so that the page isn't the last child or not by
          turns: the browser would go over the styles of all of it. */}
      <div className="contents">
        {nav && (
          <PhoneSidebar
            snapshot={snapshot}
            view={view}
            me={me}
            isLeaving={nav === "leaving"}
            mayShare={mayShare}
            calendars={calendars}
            live={live}
            startingCall={startingCall}
            onView={leaving(onView)}
            onMeetNow={leaving(onMeetNow)}
            onJoin={leaving(onJoin)}
            onInvite={leaving(onInvite)}
            onSettings={leaving(onSettings)}
            onClose={() => setSidebar(false)}
          />
        )}
      </div>
      <PlanSheet
        // Whoever signs in next sees nothing of it, also not on its way out.
        key={me}
        ref={sheet}
        planning={planning}
        snapshot={everything}
        me={me}
        live={live}
        isHeld={isHeld}
        isCovered={sidebar}
      />
    </>
  );
}
