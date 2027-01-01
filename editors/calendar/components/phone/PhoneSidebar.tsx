import type { ReactNode } from "react";
import type { CalendarSnapshot } from "../../lib/api.js";
import { useSwipe } from "../../lib/phone/use-swipe.js";
import type { Entry, ScheduleView } from "../../lib/schedule.js";
import { Icon } from "../icons.js";
import { People, UpNext } from "../Sidebar.js";
import { Button } from "../ui.js";
import { VIEWS } from "../views.js";

/** The sidebar of a phone: how to look at the calendar, calls and people. */
export function PhoneSidebar({
  snapshot,
  view,
  me,
  isLeaving,
  mayShare,
  calendars,
  live,
  startingCall,
  onView,
  onMeetNow,
  onJoin,
  onInvite,
  onSettings,
  onClose,
}: {
  snapshot: CalendarSnapshot;
  view: ScheduleView;
  me: string;
  isLeaving: boolean;
  mayShare: boolean;
  calendars: ReactNode;
  live: boolean;
  startingCall: boolean;
  onView: (view: ScheduleView) => void;
  onMeetNow: () => void;
  onJoin: (entry: Entry) => void;
  onInvite: (memberId: string) => void;
  onSettings: () => void;
  onClose: () => void;
}) {
  const swipe = useSwipe((to) => {
    if (to === "left") onClose();
  });
  const leaving = isLeaving ? "cal-leaving" : "";
  return (
    <div ref={swipe} inert={isLeaving} className="absolute inset-0 z-42">
      <button
        type="button"
        aria-label="Close the sidebar"
        onClick={onClose}
        className={`cal-fade absolute inset-0 bg-black/55 ${leaving}`}
      />
      <aside
        aria-label="Sidebar"
        className={`cal-drawer absolute top-0 bottom-[var(--cal-bar,0px)] left-[var(--cal-bar-side,0px)] flex w-[min(85vw,20rem)] flex-col bg-(--cal-canvas) shadow-(--cal-shadow) ${leaving}`}
      >
        <h1 className="shrink-0 truncate px-5 pt-4 pb-2 text-lg font-medium">
          {snapshot.name}
        </h1>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-3 pb-4 *:shrink-0">
          <div role="radiogroup" aria-label="View">
            {VIEWS.map((option) => (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={view === option.value}
                onClick={() => onView(option.value)}
                className="flex h-11 w-full items-center gap-4 rounded-full px-4 text-left text-sm font-medium aria-checked:bg-(--cal-soft) aria-checked:text-(--cal-on-soft)"
              >
                <Icon name={option.value} className="text-xl" />
                {option.label}
              </button>
            ))}
          </div>
          <UpNext snapshot={snapshot} me={me} onJoin={onJoin} />
          <Button
            icon="video"
            className="h-11 w-full rounded-2xl"
            disabled={!mayShare || !live || startingCall}
            title={live ? undefined : "Video calls aren't set up here yet"}
            onClick={onMeetNow}
          >
            {startingCall ? "Opening the room…" : "Meet now"}
          </Button>
          {calendars}
          <People
            snapshot={snapshot}
            me={me}
            canCreate={mayShare}
            onInvite={onInvite}
          />
        </div>
        <button
          type="button"
          onClick={onSettings}
          className="flex h-14 w-full shrink-0 items-center gap-4 border-t border-(--cal-line) px-7 text-left text-sm font-medium"
        >
          <Icon name="gear" className="text-xl text-(--cal-dim)" />
          Settings
        </button>
      </aside>
    </div>
  );
}
