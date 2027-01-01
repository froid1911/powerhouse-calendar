/** What the form of an event holds, and what it means. Nothing here draws. */
import type {
  CalendarEvent,
  Conference,
  EventInput,
  Recurrence,
} from "./api.js";
import {
  addDays,
  allDayIso,
  dateKey,
  LOCAL_TIMEZONE,
  timeValue,
} from "./schedule.js";
import { kindOf, type CalendarKind } from "./private/calendars.js";

export type Guest = { id: string; name: string; email: string | null };

export type Draft = {
  /** The event that is edited; a new one has none. */
  event?: CalendarEvent;
  start: Date;
  end: Date;
  allDay: boolean;
  guests: Guest[];
  /** Where a new event goes. */
  calendar?: CalendarKind;
};

export type EventForm = {
  /** A private event has no guests. What was chosen stays here. */
  calendar: CalendarKind;
  title: string;
  allDay: boolean;
  /** As the fields hold them: empty while somebody types a date. */
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  recurrence: Recurrence | "";
  until: string;
  conference: Conference;
  conferenceUrl: string;
  /** The room that was made for a private event. */
  roomId: string | null;
  location: string;
  description: string;
  color: string;
  reminder: string;
  guests: Guest[];
};

export type Range = { start: Date; end: Date };

const localDate = (date: string, time: string) =>
  new Date(`${date}T${time || "00:00"}`);

const whenOf = ({ start, end }: Range, allDay: boolean) => ({
  allDay,
  startDate: dateKey(start),
  startTime: timeValue(start),
  // The last day of an all-day event counts in full, so the form shows that day.
  endDate: dateKey(allDay ? addDays(end, -1) : end),
  endTime: timeValue(end),
});

/** `live`: whether this Switchboard can hold calls in meeting rooms. */
export function formOf(draft: Draft, live: boolean): EventForm {
  const { event } = draft;
  return {
    ...whenOf(draft, draft.allDay),
    calendar: event ? kindOf(event) : (draft.calendar ?? "shared"),
    title: event?.title ?? "",
    recurrence: event?.recurrence ?? "",
    until: event?.recurrenceUntil
      ? dateKey(new Date(event.recurrenceUntil))
      : "",
    conference: event?.conference ?? (live ? "ROOM" : "NONE"),
    conferenceUrl: event?.conferenceUrl ?? "",
    // The room of a shared event stays with that one: everybody knows it.
    roomId: event?.isPrivate ? event.roomId : null,
    location: event?.location ?? "",
    description: event?.description ?? "",
    color: event?.color ?? "",
    reminder: event ? String(event.reminders[0]?.minutesBefore ?? "") : "10",
    guests: draft.guests,
  };
}

/** A private event has a meeting room only once somebody asked for one. */
export const callOf = ({
  calendar,
  conference,
  roomId,
}: EventForm): Conference =>
  calendar === "private" && conference === "ROOM" && !roomId
    ? "NONE"
    : conference;

/** The time it says, or null while a date is missing or the end comes first. */
export function rangeOf(form: EventForm): Range | null {
  const start = localDate(form.startDate, form.allDay ? "" : form.startTime);
  const end = form.allDay
    ? addDays(localDate(form.endDate, ""), 1)
    : localDate(form.endDate, form.endTime);
  return end > start ? { start, end } : null;
}

export const withRange = (
  form: EventForm,
  range: Range,
  allDay = form.allDay,
): EventForm => ({ ...form, ...whenOf(range, allDay) });

/** A new start keeps the length of the event. */
export function withStart(
  form: EventForm,
  startDate: string,
  startTime: string,
): EventForm {
  const range = rangeOf(form);
  const next = { ...form, startDate, startTime };
  const start = localDate(startDate, form.allDay ? "" : startTime);
  if (!range || Number.isNaN(start.getTime())) return next;
  const length = range.end.getTime() - range.start.getTime();
  const end = new Date(start.getTime() + length);
  const { endDate, endTime } = whenOf({ start, end }, form.allDay);
  return { ...next, endDate, ...(form.allDay ? {} : { endTime }) };
}

export function withAllDay(form: EventForm, allDay: boolean): EventForm {
  const empty =
    !allDay &&
    form.startTime === form.endTime &&
    form.startDate === form.endDate;
  return {
    ...form,
    allDay,
    ...(empty ? { startTime: "09:00", endTime: "10:00" } : {}),
  };
}

const isSame = (a: EventForm, b: EventForm) =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * Whether something would be lost. The time of a new event isn't, nor is its
 * calendar: they are chosen again with one press.
 */
export function isTouched(form: EventForm, first: EventForm, isNew: boolean) {
  if (!isNew) return !isSame(form, first);
  const { calendar, allDay, startDate, startTime, endDate, endTime } = first;
  const same = { calendar, allDay, startDate, startTime, endDate, endTime };
  return !isSame({ ...form, ...same }, first);
}

/** Why it can't be saved, or null. */
export function problemOf(form: EventForm): string | null {
  if (!rangeOf(form)) return "The event ends before it starts. Change its end.";
  if (
    form.conference === "LINK" &&
    !/^https:\/\/[^\s/]+/i.test(form.conferenceUrl.trim())
  )
    return "Paste the full link of the call. It starts with https://.";
  return null;
}

export function inputOf(
  form: EventForm,
  { start, end }: Range,
  timezone = LOCAL_TIMEZONE,
): EventInput {
  const { allDay, recurrence, until } = form;
  const conference = callOf(form);
  const isPrivate = form.calendar === "private";
  const guests = isPrivate ? [] : form.guests;
  const isOutside = (guest: Guest) => guest.id.startsWith("mailto:");
  return {
    title: form.title.trim() || "Untitled",
    description: form.description.trim() || null,
    location: form.location.trim() || null,
    startAt: allDay ? allDayIso(form.startDate) : start.toISOString(),
    endAt: allDay ? allDayIso(dateKey(end)) : end.toISOString(),
    allDay,
    timezone,
    conference,
    conferenceUrl: conference === "LINK" ? form.conferenceUrl.trim() : null,
    color: form.color || null,
    recurrence: recurrence || null,
    recurrenceUntil:
      recurrence && until ? new Date(`${until}T23:59:59`).toISOString() : null,
    reminderMinutes: form.reminder === "" ? null : Number(form.reminder),
    attendeeIds: guests
      .filter((guest) => !isOutside(guest))
      .map((guest) => guest.id),
    guestEmails: guests.filter(isOutside).map((guest) => guest.email ?? ""),
    ...(isPrivate && { roomId: conference === "ROOM" ? form.roomId : null }),
  };
}
