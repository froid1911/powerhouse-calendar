import type { ReactNode } from "react";
import type { CalendarSnapshot } from "../lib/api.js";
import {
  addDays,
  entriesBetween,
  formatDuration,
  formatRange,
  formatShortDay,
  isBanner,
  isSameDay,
  type Entry,
} from "../lib/schedule.js";
import { useNow } from "../lib/use-now.js";
import { answerOf } from "./EventChip.js";
import { Icon } from "./icons.js";
import { MiniMonth } from "./MiniMonth.js";
import { EventTitle } from "./private/EventTitle.js";
import { Avatar, Button, IconButton } from "./ui.js";

export function Sidebar({
  snapshot,
  date,
  me,
  canCreate,
  mayShare,
  calendars,
  live,
  startingCall,
  onDate,
  onCreate,
  onMeetNow,
  onJoin,
  onInvite,
}: {
  snapshot: CalendarSnapshot;
  date: Date;
  me: string;
  canCreate: boolean;
  /** Whether others may be in it: for calls, and for events with people. */
  mayShare: boolean;
  calendars: ReactNode;
  live: boolean;
  startingCall: boolean;
  onDate: (date: Date) => void;
  onCreate: () => void;
  onMeetNow: () => void;
  onJoin: (entry: Entry) => void;
  /** Starts an event with this member as a guest. */
  onInvite: (memberId: string) => void;
}) {
  return (
    <div className="flex h-full flex-col gap-6 overflow-y-auto px-4 py-4 *:shrink-0">
      <div className="space-y-2">
        <Button
          variant="soft"
          icon="plus"
          className="h-14 w-full rounded-2xl text-base"
          disabled={!canCreate}
          onClick={onCreate}
        >
          New event
        </Button>
        <Button
          icon="video"
          className="h-11 w-full rounded-2xl"
          disabled={!mayShare || !live || startingCall}
          title={live ? undefined : "Video calls aren't set up here yet"}
          onClick={onMeetNow}
        >
          {startingCall ? "Opening the room…" : "Meet now"}
        </Button>
      </div>
      <UpNext snapshot={snapshot} me={me} onJoin={onJoin} />
      <MiniMonth date={date} onDate={onDate} />
      {calendars}
      <People
        snapshot={snapshot}
        me={me}
        canCreate={mayShare}
        onInvite={onInvite}
      />
    </div>
  );
}

/** The members, each a press away from an event with them. */
export function People({
  snapshot,
  me,
  canCreate,
  onInvite,
}: {
  snapshot: CalendarSnapshot;
  me: string;
  canCreate: boolean;
  onInvite: (memberId: string) => void;
}) {
  return (
    <section>
      <h2 className="mb-1.5 px-2 text-sm font-medium">People</h2>
      <ul>
        {snapshot.members.map((member) => (
          <li key={member.id}>
            <button
              type="button"
              disabled={!canCreate || member.id === me}
              title={
                member.id === me
                  ? undefined
                  : `Plan an event with ${member.name}`
              }
              onClick={() => onInvite(member.id)}
              className="flex w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left text-sm enabled:hover:bg-(--cal-hover)"
            >
              <Avatar
                id={member.id}
                name={member.name}
                className="size-7 text-[11px]"
              />
              <span className="truncate">
                {member.name}
                {member.id === me && " (you)"}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The next event the reader takes part in, with its countdown. */
export function UpNext({
  snapshot,
  me,
  onJoin,
}: {
  snapshot: CalendarSnapshot;
  me: string;
  onJoin: (entry: Entry) => void;
}) {
  const now = useNow(15_000);
  const next = entriesBetween(snapshot.events, now, addDays(now, 7)).find(
    (entry) =>
      !isBanner(entry) &&
      entry.event.attendees.some((attendee) => attendee.id === me) &&
      answerOf(entry, me) !== "no",
  );
  if (!next) return null;
  const minutes = Math.ceil((next.start.getTime() - now.getTime()) / 60_000);
  const running = minutes <= 0;
  return (
    <section className="rounded-2xl bg-(--cal-surface) p-4 text-sm">
      <p
        className={
          running ? "font-medium text-(--cal-now)" : "text-(--cal-dim)"
        }
      >
        {running ? "Happening now" : `Up next in ${formatDuration(minutes)}`}
      </p>
      <h2 className="mt-1 line-clamp-2 text-base font-medium">
        <EventTitle event={next.event} />
      </h2>
      <p className="text-(--cal-dim)">
        {!isSameDay(next.start, now) && `${formatShortDay(next.start)}, `}
        {formatRange(next.start, next.end)}
      </p>
      {next.event.conference !== "NONE" && (
        <Button
          variant={minutes <= 10 ? "primary" : "outline"}
          className="mt-3 h-9 w-full"
          onClick={() => onJoin(next)}
        >
          Join the call
        </Button>
      )}
    </section>
  );
}

/** Shows that a call goes on while the reader is in the calendar. */
export function CallPill({
  title,
  knocks,
  onReturn,
}: {
  title: string;
  /** Who asks to join, or null. */
  knocks: string | null;
  onReturn: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onReturn}
      className="flex h-10 min-w-0 items-center gap-2 rounded-full bg-(--cal-now) px-4 text-sm font-medium text-white dark:text-black!"
    >
      <Icon name="video" className="text-lg" />
      <span role="status" className="truncate">
        {knocks ? `${knocks}: back to the call` : `Back to ${title}`}
      </span>
    </button>
  );
}
