/**
 * Version 1 of the Calendar document model: one calendar drive holds a
 * Calendar document and many Meeting Room documents. The Calendar document
 * holds members, availability rules, and event drafts/schedules that point at
 * dedicated rooms.
 */
import { defineDocumentModel, ph } from "document-model";

export const CalendarMemberRole = ph.enum("CalendarMemberRole", {
  values: ["OWNER", "ADMIN", "MEMBER", "GUEST"],
});

export const EventStatus = ph.enum("EventStatus", {
  values: ["PLANNED", "CANCELLED"],
});

export const AttendeeResponse = ph.enum("AttendeeResponse", {
  values: ["YES", "NO", "MAYBE"],
});

/** ROOM: the event's own meeting room. LINK: an outside call, such as Google Meet. */
export const EventConference = ph.enum("EventConference", {
  values: ["ROOM", "LINK", "NONE"],
});

export const EventRecurrence = ph.enum("EventRecurrence", {
  values: ["DAILY", "WEEKDAYS", "WEEKLY", "BIWEEKLY", "MONTHLY", "YEARLY"],
});

export const AvailabilityKind = ph.enum("AvailabilityKind", {
  values: ["WORK", "BUSY", "FREE"],
});

export const CalendarWeekday = ph.enum("CalendarWeekday", {
  values: [
    "MONDAY",
    "TUESDAY",
    "WEDNESDAY",
    "THURSDAY",
    "FRIDAY",
    "SATURDAY",
    "SUNDAY",
  ],
});

export const CalendarMember = ph.object("CalendarMember", {
  fields: {
    id: ph.String({ required: true }),
    name: ph.String({ required: true }),
    role: ph.ref(CalendarMemberRole, { required: true }),
    email: ph.String(),
    avatarColor: ph.String(),
    joinedAt: ph.DateTime({ required: true }),
  },
});

export const AvailabilityRule = ph.object("AvailabilityRule", {
  fields: {
    id: ph.OID({ required: true }),
    weekday: ph.ref(CalendarWeekday, { required: true }),
    startMinutes: ph.Int({ required: true }),
    endMinutes: ph.Int({ required: true }),
    kind: ph.ref(AvailabilityKind, { required: true }),
  },
});

export const EventAttendee = ph.object("EventAttendee", {
  fields: {
    id: ph.String({ required: true }),
    name: ph.String({ required: true }),
    email: ph.String(),
    response: ph.ref(AttendeeResponse),
  },
});

export const CalendarReminder = ph.object("CalendarReminder", {
  fields: {
    id: ph.OID({ required: true }),
    minutesBefore: ph.Int({ required: true }),
  },
});

export const CalendarEvent = ph.object("CalendarEvent", {
  fields: {
    id: ph.OID({ required: true }),
    title: ph.String({ required: true }),
    description: ph.String(),
    location: ph.String(),
    startAt: ph.DateTime({ required: true }),
    endAt: ph.DateTime({ required: true }),
    allDay: ph.Boolean({ required: true }),
    timezone: ph.String(),
    status: ph.ref(EventStatus, { required: true }),
    createdBy: ph.String({ required: true }),
    conference: ph.ref(EventConference, { required: true }),
    conferenceUrl: ph.String(),
    roomId: ph.PHID(),
    color: ph.String(),
    attendees: ph.list(ph.ref(EventAttendee, { required: true }), {
      required: true,
    }),
    reminders: ph.list(ph.ref(CalendarReminder, { required: true }), {
      required: true,
    }),
    recurrence: ph.ref(EventRecurrence),
    recurrenceUntil: ph.DateTime(),
    updatedAt: ph.DateTime({ required: true }),
  },
});

export const calendarModel = defineDocumentModel({
  id: "calendar/calendar",
  name: "Calendar",
  description:
    "A shared calendar with members, availability rules, events, and links to meeting-room documents.",
  extension: ".cal",
  version: 1,
  author: {
    name: "powerhouse-calendar",
    website: null,
  },
  scopes: {
    global: {
      schema: ph.object("CalendarState", {
        fields: {
          name: ph.String({ required: true }),
          description: ph.String(),
          timezone: ph.String({ required: true }),
          defaultDurationMinutes: ph.Int({ required: true }),
          members: ph.list(ph.ref(CalendarMember, { required: true }), {
            required: true,
          }),
          availability: ph.list(ph.ref(AvailabilityRule, { required: true }), {
            required: true,
          }),
          events: ph.list(ph.ref(CalendarEvent, { required: true }), {
            required: true,
          }),
        },
      }),
      initialValue: {
        name: "",
        description: null,
        timezone: "UTC",
        defaultDurationMinutes: 30,
        members: [],
        availability: [],
        events: [],
      },
    },
  },
});
