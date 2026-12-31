import { useMemo, useState } from "react";
import type { CalendarSnapshot } from "../lib/api.js";
import {
  addDays,
  dateKey,
  entriesBetween,
  formatDay,
  formatDuration,
  formatMonth,
  formatRange,
  formatShortDay,
  formatWeekday,
  isBanner,
  isSameDay,
  monthDays,
  shiftDate,
  type Entry,
} from "../lib/schedule.js";
import { useNow } from "../lib/use-now.js";
import { useWeekStart } from "../lib/week-start.js";
import { answerOf } from "./EventChip.js";
import { Icon } from "./icons.js";
import { Avatar, Button, IconButton } from "./ui.js";

export function Sidebar({
  snapshot,
  date,
  me,
  canCreate,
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
          disabled={!canCreate || !live || startingCall}
          title={
            live ? undefined : "Video calls aren't set up on this Switchboard"
          }
          onClick={onMeetNow}
        >
          {startingCall ? "Opening the room…" : "Meet now"}
        </Button>
      </div>
      <UpNext snapshot={snapshot} me={me} onJoin={onJoin} />
      <MiniMonth date={date} onDate={onDate} />
      <People
        snapshot={snapshot}
        me={me}
        canCreate={canCreate}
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
        {next.event.title}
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

export function MiniMonth({
  date,
  isLarge = false,
  onDate,
}: {
  date: Date;
  /** Under a finger. */
  isLarge?: boolean;
  onDate: (date: Date) => void;
}) {
  const firstDay = useWeekStart();
  const [shown, setShown] = useState(date);
  const [followed, setFollowed] = useState(date);
  // The small month follows the main view, and can be paged on its own.
  if (followed !== date) {
    setFollowed(date);
    setShown(date);
  }
  const days = useMemo(() => monthDays(shown), [shown, firstDay]);
  const today = new Date();
  return (
    <section aria-label="Pick a date">
      <div className="flex items-center justify-between pl-2">
        <h2 className="text-sm font-medium">{formatMonth(shown)}</h2>
        <div className="flex">
          <IconButton
            icon="left"
            label="Previous month"
            className={isLarge ? "size-11" : "size-8 text-sm"}
            onClick={() => setShown(shiftDate(shown, "month", -1))}
          />
          <IconButton
            icon="right"
            label="Next month"
            className={isLarge ? "size-11" : "size-8 text-sm"}
            onClick={() => setShown(shiftDate(shown, "month", 1))}
          />
        </div>
      </div>
      <div
        className={`mt-1 grid grid-cols-7 place-items-center gap-y-0.5 tabular-nums ${isLarge ? "text-sm" : "text-xs"}`}
      >
        {days.slice(0, 7).map((day) => (
          <span key={day.getDay()} className="py-1 text-(--cal-dim)">
            {formatWeekday(day).slice(0, 1)}
          </span>
        ))}
        {days.map((day) => {
          const isToday = isSameDay(day, today);
          const selected = isSameDay(day, date);
          return (
            <button
              key={dateKey(day)}
              type="button"
              aria-label={formatDay(day)}
              aria-pressed={selected}
              onClick={() => onDate(day)}
              className={`grid place-items-center rounded-full ${isLarge ? "size-10" : "size-8"} ${
                isToday
                  ? "bg-(--cal-accent) font-semibold text-(--cal-on-accent)"
                  : selected
                    ? "bg-(--cal-soft) text-(--cal-on-soft)"
                    : `hover:bg-(--cal-hover) ${day.getMonth() === shown.getMonth() ? "" : "text-(--cal-dim) opacity-60"}`
              }`}
            >
              {day.getDate()}
            </button>
          );
        })}
      </div>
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
