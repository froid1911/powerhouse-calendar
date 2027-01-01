import type { ReactNode } from "react";
import type { CalendarSnapshot, Conference, Recurrence } from "../lib/api.js";
import {
  callOf,
  rangeOf,
  withAllDay,
  withStart,
  type EventForm,
} from "../lib/event-form.js";
import {
  entriesBetween,
  formatDuration,
  formatRange,
  REPEAT_LABELS,
} from "../lib/schedule.js";
import type { Plan, Planning } from "../lib/use-plan.js";
import { ColorChoice } from "./ColorChoice.js";
import { Icon, type IconName } from "./icons.js";
import { PeoplePicker } from "./PeoplePicker.js";
import { CalendarChoice, calendarNote } from "./private/CalendarChoice.js";
import { RoomLink } from "./private/RoomLink.js";
import { Input, Notice, Select, Spinner } from "./ui.js";

const REMINDERS = [
  { value: "", label: "No reminder" },
  { value: "0", label: "When it starts" },
  { value: "5", label: "5 minutes before" },
  { value: "10", label: "10 minutes before" },
  { value: "30", label: "30 minutes before" },
  { value: "60", label: "1 hour before" },
  { value: "1440", label: "1 day before" },
];

const CONFERENCES: Array<{ value: Conference; label: string }> = [
  { value: "ROOM", label: "Meeting room" },
  { value: "LINK", label: "Other link" },
  { value: "NONE", label: "No call" },
];

const TIME = "!w-29.5 pointer-coarse:!w-33 shrink-0 !pr-1.5 !pl-2";

function Row({ icon, children }: { icon: IconName; children: ReactNode }) {
  return (
    <div className="flex gap-4">
      <span className="grid h-10 w-6 shrink-0 place-items-center text-(--cal-dim)">
        <Icon name={icon} />
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** All of an event but its title, in the dialog and in a phone's sheet. */
export function EventFields({
  planning: { calendars, rooms, makeRoom, change: onChange },
  plan: { form, event, isMakingRoom, roomProblem },
  snapshot,
  me,
  live,
}: {
  planning: Planning;
  /** As long as a phone's sheet is on its way out, the one that was planned. */
  plan: Plan;
  snapshot: CalendarSnapshot;
  me: string;
  /** Whether this Switchboard can hold calls in meeting rooms. */
  live: boolean;
}) {
  const range = rangeOf(form);
  const call = callOf(form);
  const isPrivate = form.calendar === "private";
  const note = calendarNote(form, event);
  const set = (more: Partial<EventForm>) => onChange({ ...form, ...more });

  const busy = new Map<string, string>();
  if (!form.allDay && range) {
    for (const entry of entriesBetween(
      snapshot.events,
      range.start,
      range.end,
    )) {
      if (entry.event.id === event?.id || entry.event.allDay) continue;
      for (const attendee of entry.event.attendees) {
        if (attendee.response === "NO") continue;
        busy.set(
          attendee.id,
          `Busy ${formatRange(entry.start, entry.end)}: ${entry.event.title}`,
        );
      }
    }
  }

  return (
    <div
      className={`grid gap-x-8 gap-y-6 ${isPrivate ? "" : "md:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]"}`}
    >
      <div className="space-y-5">
        {(calendars.length > 1 || note) && (
          <Row icon="calendar">
            <CalendarChoice
              calendars={calendars}
              form={form}
              onChange={onChange}
            />
            {note && <p className="mt-2 text-sm text-(--cal-dim)">{note}</p>}
          </Row>
        )}
        <Row icon="clock">
          {/* The two dates stand in a column, and so do the times. */}
          <div className="flex flex-wrap items-center gap-2 max-md:flex-col max-md:items-stretch!">
            <div className="flex gap-2">
              <Input
                type="date"
                required
                aria-label="Start date"
                className="!w-38 max-md:!w-full"
                value={form.startDate}
                onChange={(change) =>
                  onChange(withStart(form, change.target.value, form.startTime))
                }
              />
              {!form.allDay && (
                <Input
                  type="time"
                  required
                  aria-label="Start time"
                  className={TIME}
                  value={form.startTime}
                  onChange={(change) =>
                    onChange(
                      withStart(form, form.startDate, change.target.value),
                    )
                  }
                />
              )}
            </div>
            {form.allDay && (
              <span className="text-sm text-(--cal-dim) max-md:hidden">to</span>
            )}
            <div className="flex gap-2">
              <Input
                type="date"
                required
                aria-label="End date"
                className="!w-38 max-md:!w-full"
                min={form.startDate}
                value={form.endDate}
                onChange={(change) => set({ endDate: change.target.value })}
              />
              {!form.allDay && (
                <Input
                  type="time"
                  required
                  aria-label="End time"
                  className={TIME}
                  value={form.endTime}
                  onChange={(change) => set({ endTime: change.target.value })}
                />
              )}
            </div>
          </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                className="size-4 accent-(--cal-accent)"
                checked={form.allDay}
                onChange={(change) =>
                  onChange(withAllDay(form, change.target.checked))
                }
              />
              All day
            </label>
            {!form.allDay && range && (
              <span className="text-(--cal-dim)">
                {formatDuration(
                  (range.end.getTime() - range.start.getTime()) / 60_000,
                )}
              </span>
            )}
          </div>
        </Row>
        <Row icon="repeat">
          <div className="flex flex-wrap items-center gap-2">
            <Select
              aria-label="Repeat"
              className="!w-48"
              value={form.recurrence}
              onChange={(change) =>
                set({ recurrence: change.target.value as Recurrence | "" })
              }
            >
              <option value="">Doesn't repeat</option>
              {Object.entries(REPEAT_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
            {form.recurrence && (
              <label className="flex items-center gap-2 text-sm text-(--cal-dim)">
                until
                <Input
                  type="date"
                  className="!w-38"
                  min={form.startDate}
                  value={form.until}
                  onChange={(change) => set({ until: change.target.value })}
                />
              </label>
            )}
          </div>
        </Row>
        <Row icon="video">
          <div
            role="radiogroup"
            aria-label="Video call"
            className="inline-flex rounded-full bg-(--cal-hover) p-1 text-sm whitespace-nowrap"
          >
            {CONFERENCES.filter(
              ({ value }) =>
                value !== "ROOM" || !isPrivate || rooms.mayMake || form.roomId,
            ).map((option) => (
              <label
                key={option.value}
                className="cursor-pointer rounded-full px-4 py-1.5 max-sm:px-3 has-checked:bg-(--cal-accent) has-checked:font-medium has-checked:text-(--cal-on-accent) has-focus-visible:outline-2"
              >
                <input
                  type="radio"
                  name="conference"
                  className="sr-only"
                  checked={call === option.value}
                  disabled={isMakingRoom}
                  onChange={() =>
                    isPrivate && option.value === "ROOM"
                      ? void makeRoom()
                      : set({ conference: option.value })
                  }
                />
                {option.label}
              </label>
            ))}
          </div>
          {isMakingRoom && (
            <div className="mt-3">
              <Spinner label="Making the meeting room…" />
            </div>
          )}
          {call === "ROOM" && isPrivate && form.roomId && (
            <RoomLink link={rooms.linkOf(form.roomId)} />
          )}
          {roomProblem && (
            <div className="mt-2">
              <Notice>{roomProblem}</Notice>
            </div>
          )}
          {call === "ROOM" && !isPrivate && (
            <p className="mt-2 text-sm text-(--cal-dim)">
              {live
                ? "The event gets its own room for video, screen sharing and chat."
                : "Video calls aren't set up here yet, so nobody could join."}
            </p>
          )}
          {call === "LINK" && (
            <div className="mt-2 space-y-1.5">
              <Input
                type="url"
                aria-label="Link of the call"
                placeholder="https://meet.google.com/abc-defg-hij"
                value={form.conferenceUrl}
                onChange={(change) =>
                  set({ conferenceUrl: change.target.value })
                }
              />
              <p className="text-sm text-(--cal-dim)">
                Paste a Google Meet, Zoom or Teams link, or{" "}
                <a
                  href="https://meet.google.com/new"
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-(--cal-accent) underline underline-offset-2"
                >
                  open a new Google Meet
                </a>{" "}
                and copy its link.
              </p>
            </div>
          )}
        </Row>
        <Row icon="pin">
          <Input
            aria-label="Location"
            placeholder="Add a location"
            value={form.location}
            onChange={(change) => set({ location: change.target.value })}
          />
        </Row>
        <Row icon="text">
          <textarea
            aria-label="Description"
            placeholder="Add a description or an agenda"
            rows={4}
            value={form.description}
            onChange={(change) => set({ description: change.target.value })}
            className="w-full rounded-lg border border-(--cal-line) bg-(--cal-surface) px-3 py-2 text-sm pointer-coarse:text-base! placeholder:text-(--cal-dim)"
          />
        </Row>
        <Row icon="bell">
          <div className="flex flex-wrap items-center gap-4">
            <Select
              aria-label="Reminder"
              className="!w-48"
              value={form.reminder}
              onChange={(change) => set({ reminder: change.target.value })}
            >
              {REMINDERS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
            <ColorChoice
              value={form.color}
              isPrivate={isPrivate}
              onChange={(color) => set({ color })}
            />
          </div>
        </Row>
      </div>
      {!isPrivate && (
        <section
          aria-label="Guests"
          className="md:border-l md:border-(--cal-line) md:pl-8"
        >
          <h3 className="mb-3 text-sm font-medium">Guests</h3>
          <PeoplePicker
            members={snapshot.members}
            guests={form.guests}
            organizerId={event?.createdBy ?? me}
            busy={busy}
            onChange={(guests) => set({ guests })}
          />
        </section>
      )}
    </div>
  );
}
