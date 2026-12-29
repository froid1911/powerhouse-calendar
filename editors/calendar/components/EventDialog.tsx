import { useState, type FormEvent, type ReactNode } from "react";
import type {
  CalendarEvent,
  CalendarSnapshot,
  Conference,
  EventInput,
  Recurrence,
} from "../lib/api.js";
import {
  addDays,
  allDayIso,
  dateKey,
  entriesBetween,
  formatDuration,
  formatRange,
  LOCAL_TIMEZONE,
  REPEAT_LABELS,
  timeValue,
} from "../lib/schedule.js";
import { Icon, type IconName } from "./icons.js";
import { PeoplePicker, type Guest } from "./PeoplePicker.js";
import { Button, Dialog, Input, Notice, Select } from "./ui.js";

export type Draft = {
  /** The event that is edited; a new one has none. */
  event?: CalendarEvent;
  start: Date;
  end: Date;
  allDay: boolean;
  guests: Guest[];
};

const COLORS = [
  { value: "", label: "Blue" },
  { value: "leaf", label: "Green" },
  { value: "grape", label: "Purple" },
  { value: "coral", label: "Orange" },
  { value: "sun", label: "Yellow" },
  { value: "rose", label: "Pink" },
  { value: "slate", label: "Grey" },
];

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

const localDate = (date: string, time: string) =>
  new Date(`${date}T${time || "00:00"}`);

export function EventDialog({
  draft,
  snapshot,
  me,
  live,
  onSave,
  onClose,
}: {
  draft: Draft;
  snapshot: CalendarSnapshot;
  me: string;
  /** Whether this Switchboard can hold calls in meeting rooms. */
  live: boolean;
  onSave: (input: EventInput) => Promise<boolean>;
  onClose: () => void;
}) {
  const { event } = draft;
  const [title, setTitle] = useState(event?.title ?? "");
  const [allDay, setAllDay] = useState(draft.allDay);
  const [startDate, setStartDate] = useState(dateKey(draft.start));
  const [startTime, setStartTime] = useState(timeValue(draft.start));
  // The last day of an all-day event counts in full, so the form shows that day.
  const [endDate, setEndDate] = useState(
    dateKey(draft.allDay ? addDays(draft.end, -1) : draft.end),
  );
  const [endTime, setEndTime] = useState(timeValue(draft.end));
  const [recurrence, setRecurrence] = useState<Recurrence | "">(
    event?.recurrence ?? "",
  );
  const [until, setUntil] = useState(
    event?.recurrenceUntil ? dateKey(new Date(event.recurrenceUntil)) : "",
  );
  const [conference, setConference] = useState<Conference>(
    event?.conference ?? (live ? "ROOM" : "NONE"),
  );
  const [conferenceUrl, setConferenceUrl] = useState(
    event?.conferenceUrl ?? "",
  );
  const [location, setLocation] = useState(event?.location ?? "");
  const [description, setDescription] = useState(event?.description ?? "");
  const [color, setColor] = useState(event?.color ?? "");
  const [reminder, setReminder] = useState(
    event ? String(event.reminders[0]?.minutesBefore ?? "") : "10",
  );
  const [guests, setGuests] = useState(draft.guests);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const typed = JSON.stringify([
    title,
    allDay,
    startDate,
    startTime,
    endDate,
    endTime,
    recurrence,
    until,
    conference,
    conferenceUrl,
    location,
    description,
    color,
    reminder,
    guests,
  ]);
  const [untouched] = useState(typed);

  const start = localDate(startDate, allDay ? "" : startTime);
  const end = allDay
    ? addDays(localDate(endDate, ""), 1)
    : localDate(endDate, endTime);
  const minutes = (end.getTime() - start.getTime()) / 60_000;

  /** A new start keeps the length of the event. */
  function moveStart(date: string, time: string) {
    const next = localDate(date, time);
    if (!Number.isNaN(next.getTime()) && minutes > 0) {
      const moved = new Date(next.getTime() + minutes * 60_000);
      setEndDate(dateKey(allDay ? addDays(moved, -1) : moved));
      if (!allDay) setEndTime(timeValue(moved));
    }
    setStartDate(date);
    setStartTime(time);
  }

  const busy = new Map<string, string>();
  if (!allDay && minutes > 0) {
    for (const entry of entriesBetween(snapshot.events, start, end)) {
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

  async function submit(submitted: FormEvent) {
    submitted.preventDefault();
    if (!(minutes > 0)) {
      setError("The event ends before it starts. Change its end.");
      return;
    }
    const link = conferenceUrl.trim();
    if (conference === "LINK" && !/^https:\/\/[^\s/]+/i.test(link)) {
      setError("Paste the full link of the call. It starts with https://.");
      return;
    }
    setError(null);
    setSaving(true);
    const saved = await onSave({
      title: title.trim() || "Untitled",
      description: description.trim() || null,
      location: location.trim() || null,
      startAt: allDay ? allDayIso(startDate) : start.toISOString(),
      endAt: allDay ? allDayIso(dateKey(end)) : end.toISOString(),
      allDay,
      timezone: event?.timezone ?? LOCAL_TIMEZONE,
      conference,
      conferenceUrl: conference === "LINK" ? link : null,
      color: color || null,
      recurrence: recurrence || null,
      recurrenceUntil:
        recurrence && until
          ? new Date(`${until}T23:59:59`).toISOString()
          : null,
      reminderMinutes: reminder === "" ? null : Number(reminder),
      attendeeIds: guests
        .filter((guest) => !guest.id.startsWith("mailto:"))
        .map((guest) => guest.id),
      guestEmails: guests
        .filter((guest) => guest.id.startsWith("mailto:"))
        .map((guest) => guest.email ?? ""),
    });
    setSaving(false);
    if (saved) onClose();
  }

  return (
    <Dialog
      title={event ? "Edit event" : "New event"}
      onClose={onClose}
      outside={saving ? "stay" : typed === untouched ? "close" : "ask"}
      className="max-w-4xl"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            type="submit"
            form="calendar-event"
            variant="primary"
            disabled={saving}
          >
            {saving ? "Saving…" : event ? "Save changes" : "Create event"}
          </Button>
        </>
      }
    >
      <form
        id="calendar-event"
        onSubmit={(submitted) => void submit(submitted)}
        className="space-y-5"
      >
        <input
          data-autofocus
          aria-label="Title"
          placeholder="Add a title"
          maxLength={160}
          value={title}
          onChange={(change) => setTitle(change.target.value)}
          className="w-full border-b-2 border-(--cal-line) bg-transparent pb-2 text-2xl text-(--cal-ink) placeholder:text-(--cal-dim) focus:border-(--cal-accent) focus:outline-none"
        />
        {error && <Notice>{error}</Notice>}
        {event?.recurrence && (
          <p className="text-sm text-(--cal-dim)">
            Changes apply to every repeat of this event.
          </p>
        )}
        <div className="grid gap-x-8 gap-y-6 md:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
          <div className="space-y-5">
            <Row icon="clock">
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  type="date"
                  required
                  aria-label="Start date"
                  className="!w-38"
                  value={startDate}
                  onChange={(change) =>
                    moveStart(change.target.value, startTime)
                  }
                />
                {!allDay && (
                  <Input
                    type="time"
                    required
                    aria-label="Start time"
                    className="!w-29.5 !pr-1.5 !pl-2"
                    value={startTime}
                    onChange={(change) =>
                      moveStart(startDate, change.target.value)
                    }
                  />
                )}
                <span className="text-sm text-(--cal-dim)">to</span>
                {!allDay && (
                  <Input
                    type="time"
                    required
                    aria-label="End time"
                    className="!w-29.5 !pr-1.5 !pl-2"
                    value={endTime}
                    onChange={(change) => setEndTime(change.target.value)}
                  />
                )}
                <Input
                  type="date"
                  required
                  aria-label="End date"
                  className="!w-38"
                  min={startDate}
                  value={endDate}
                  onChange={(change) => setEndDate(change.target.value)}
                />
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    className="size-4 accent-(--cal-accent)"
                    checked={allDay}
                    onChange={(change) => {
                      setAllDay(change.target.checked);
                      if (
                        !change.target.checked &&
                        startTime === endTime &&
                        startDate === endDate
                      ) {
                        setStartTime("09:00");
                        setEndTime("10:00");
                      }
                    }}
                  />
                  All day
                </label>
                {!allDay && minutes > 0 && (
                  <span className="text-(--cal-dim)">
                    {formatDuration(minutes)}
                  </span>
                )}
              </div>
            </Row>
            <Row icon="repeat">
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  aria-label="Repeat"
                  className="!w-48"
                  value={recurrence}
                  onChange={(change) =>
                    setRecurrence(change.target.value as Recurrence | "")
                  }
                >
                  <option value="">Doesn't repeat</option>
                  {Object.entries(REPEAT_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </Select>
                {recurrence && (
                  <label className="flex items-center gap-2 text-sm text-(--cal-dim)">
                    until
                    <Input
                      type="date"
                      className="!w-38"
                      min={startDate}
                      value={until}
                      onChange={(change) => setUntil(change.target.value)}
                    />
                  </label>
                )}
              </div>
            </Row>
            <Row icon="video">
              <div
                role="radiogroup"
                aria-label="Video call"
                className="inline-flex rounded-full bg-(--cal-hover) p-1 text-sm"
              >
                {CONFERENCES.map((option) => (
                  <label
                    key={option.value}
                    className="cursor-pointer rounded-full px-4 py-1.5 has-checked:bg-(--cal-accent) has-checked:font-medium has-checked:text-(--cal-on-accent) has-focus-visible:outline-2"
                  >
                    <input
                      type="radio"
                      name="conference"
                      className="sr-only"
                      checked={conference === option.value}
                      onChange={() => setConference(option.value)}
                    />
                    {option.label}
                  </label>
                ))}
              </div>
              {conference === "ROOM" && (
                <p className="mt-2 text-sm text-(--cal-dim)">
                  {live
                    ? "The event gets its own room for video, screen sharing and chat."
                    : "Video calls aren't set up on this Switchboard yet, so nobody could join."}
                </p>
              )}
              {conference === "LINK" && (
                <div className="mt-2 space-y-1.5">
                  <Input
                    type="url"
                    aria-label="Link of the call"
                    placeholder="https://meet.google.com/abc-defg-hij"
                    value={conferenceUrl}
                    onChange={(change) => setConferenceUrl(change.target.value)}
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
                value={location}
                onChange={(change) => setLocation(change.target.value)}
              />
            </Row>
            <Row icon="text">
              <textarea
                aria-label="Description"
                placeholder="Add a description or an agenda"
                rows={4}
                value={description}
                onChange={(change) => setDescription(change.target.value)}
                className="w-full rounded-lg border border-(--cal-line) bg-(--cal-surface) px-3 py-2 text-sm placeholder:text-(--cal-dim)"
              />
            </Row>
            <Row icon="bell">
              <div className="flex flex-wrap items-center gap-4">
                <Select
                  aria-label="Reminder"
                  className="!w-48"
                  value={reminder}
                  onChange={(change) => setReminder(change.target.value)}
                >
                  {REMINDERS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </Select>
                <div
                  role="radiogroup"
                  aria-label="Colour"
                  className="flex gap-1.5"
                >
                  {COLORS.map((option) => (
                    <label
                      key={option.value}
                      title={option.label}
                      data-hue={option.value}
                      className="grid size-7 cursor-pointer place-items-center rounded-full bg-(--hue) text-(--hue-ink) has-focus-visible:outline-2 has-focus-visible:outline-offset-2"
                    >
                      <input
                        type="radio"
                        name="color"
                        aria-label={option.label}
                        className="sr-only"
                        checked={color === option.value}
                        onChange={() => setColor(option.value)}
                      />
                      {color === option.value && (
                        <Icon name="check" className="text-base" />
                      )}
                    </label>
                  ))}
                </div>
              </div>
            </Row>
          </div>
          <section
            aria-label="Guests"
            className="md:border-l md:border-(--cal-line) md:pl-8"
          >
            <h3 className="mb-3 text-sm font-medium">Guests</h3>
            <PeoplePicker
              members={snapshot.members}
              guests={guests}
              organizerId={event?.createdBy ?? me}
              busy={busy}
              onChange={setGuests}
            />
          </section>
        </div>
      </form>
    </Dialog>
  );
}
