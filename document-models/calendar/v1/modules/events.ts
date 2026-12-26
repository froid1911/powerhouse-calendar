/**
 * Events: create, edit, cancel, RSVP, and connect an event to a room.
 */
import { ph } from "document-model";
import {
  AttendeeResponse,
  calendarModel,
  EventConference,
  EventRecurrence,
  EventStatus,
} from "../definition.js";
import {
  DuplicateEvent,
  InvalidEvent,
  MissingEvent,
  EventConflict,
  InvalidAttendees,
  MissingMember,
} from "../errors.js";

export const EventAttendeeInput = ph.input("EventAttendeeInput", {
  fields: {
    id: ph.String({ required: true }),
    name: ph.String({ required: true }),
    email: ph.String(),
    response: ph.ref(AttendeeResponse),
  },
});

const clean = (value: string): string =>
  value.trim().replace(/\s+/g, " ").slice(0, 160);
const MAX_ATTENDEES = 50;
const MAX_URL = 2000;

/** Only https links are stored, so no editor can render a script URL. */
function isHttpsUrl(value: string): boolean {
  return value.length <= MAX_URL && /^https:\/\/[^\s/]+\S*$/i.test(value);
}

function isEmail(value: string): boolean {
  return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function validTimes(startAt: string, endAt: string): boolean {
  const start = Date.parse(startAt);
  const end = Date.parse(endAt);
  return Number.isFinite(start) && Number.isFinite(end) && end > start;
}

function overlaps(
  events: Array<{
    id: string;
    status: "PLANNED" | "CANCELLED";
    startAt: string;
    endAt: string;
  }>,
  startAt: string,
  endAt: string,
  ignoreId: string | null,
): boolean {
  const start = Date.parse(startAt);
  const end = Date.parse(endAt);
  return events.some((event) => {
    if (event.status !== "PLANNED" || event.id === ignoreId) return false;
    return Date.parse(event.startAt) < end && Date.parse(event.endAt) > start;
  });
}

export const calendarEvents = calendarModel.module("events", {
  operations: ({ global }) => ({
    createEvent: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          title: ph.String({ required: true }),
          description: ph.String(),
          location: ph.String(),
          startAt: ph.DateTime({ required: true }),
          endAt: ph.DateTime({ required: true }),
          allDay: ph.Boolean({ required: true }),
          timezone: ph.String(),
          createdBy: ph.String({ required: true }),
          conference: ph.ref(EventConference),
          conferenceUrl: ph.String(),
          roomId: ph.PHID(),
          color: ph.String(),
          attendees: ph.list(ph.ref(EventAttendeeInput, { required: true }), {
            required: true,
          }),
          recurrence: ph.ref(EventRecurrence),
          recurrenceUntil: ph.DateTime(),
          updatedAt: ph.DateTime({ required: true }),
          allowOverlap: ph.Boolean({ required: true }),
        },
      }),
      errors: [DuplicateEvent, InvalidEvent, EventConflict, InvalidAttendees],
      reduce(state, input, { errors }) {
        if (state.events.some((event) => event.id === input.id)) {
          throw new errors.DuplicateEvent(`Event ${input.id} already exists.`);
        }
        const title = clean(input.title);
        if (!title && !input.allDay) {
          throw new errors.InvalidEvent("An event needs a title.");
        }
        if (!validTimes(input.startAt, input.endAt)) {
          throw new errors.InvalidEvent("An event needs a valid date range.");
        }
        if (
          !input.allowOverlap &&
          overlaps(state.events, input.startAt, input.endAt, null)
        ) {
          throw new errors.EventConflict(
            "Another event already uses this time.",
          );
        }
        const conference = input.conference ?? "ROOM";
        const conferenceUrl = input.conferenceUrl?.trim() || null;
        if (conferenceUrl && !isHttpsUrl(conferenceUrl)) {
          throw new errors.InvalidEvent(
            "A video call link must start with https://.",
          );
        }
        if (conference === "LINK" && !conferenceUrl) {
          throw new errors.InvalidEvent("Add the link of the video call.");
        }
        const attendees = normalizeAttendees(
          state.members.map((member) => member.id),
          input.attendees,
          input.createdBy,
          errors,
        );
        state.events.push({
          id: input.id,
          title: title || "Untitled",
          description: input.description?.trim() || null,
          location: input.location?.trim() || null,
          startAt: new Date(input.startAt).toISOString(),
          endAt: new Date(input.endAt).toISOString(),
          allDay: input.allDay,
          timezone: input.timezone?.trim() || state.timezone,
          status: "PLANNED",
          createdBy: input.createdBy,
          conference,
          conferenceUrl: conference === "LINK" ? conferenceUrl : null,
          roomId: input.roomId || null,
          color: input.color?.trim() || null,
          attendees,
          reminders: [],
          recurrence: input.recurrence ?? null,
          recurrenceUntil: input.recurrence
            ? (input.recurrenceUntil ?? null)
            : null,
          updatedAt: input.updatedAt,
        });
      },
    }),

    updateEvent: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          title: ph.String(),
          description: ph.String(),
          location: ph.String(),
          startAt: ph.DateTime(),
          endAt: ph.DateTime(),
          allDay: ph.Boolean(),
          timezone: ph.String(),
          conference: ph.ref(EventConference),
          conferenceUrl: ph.String(),
          roomId: ph.PHID(),
          color: ph.String(),
          attendees: ph.list(ph.ref(EventAttendeeInput, { required: true })),
          recurrence: ph.ref(EventRecurrence),
          recurrenceUntil: ph.DateTime(),
          updatedAt: ph.DateTime({ required: true }),
          allowOverlap: ph.Boolean({ required: true }),
        },
      }),
      errors: [MissingEvent, InvalidEvent, EventConflict, InvalidAttendees],
      reduce(state, input, { errors }) {
        const event = state.events.find((item) => item.id === input.id);
        if (!event)
          throw new errors.MissingEvent(`No event has id ${input.id}.`);
        const startAt = input.startAt ?? event.startAt;
        const endAt = input.endAt ?? event.endAt;
        if (!validTimes(startAt, endAt)) {
          throw new errors.InvalidEvent("An event needs a valid date range.");
        }
        if (
          !input.allowOverlap &&
          overlaps(state.events, startAt, endAt, event.id)
        ) {
          throw new errors.EventConflict(
            "Another event already uses this time.",
          );
        }
        const conference = input.conference ?? event.conference;
        const conferenceUrl =
          input.conferenceUrl === undefined
            ? event.conferenceUrl
            : input.conferenceUrl?.trim() || null;
        if (conferenceUrl && !isHttpsUrl(conferenceUrl)) {
          throw new errors.InvalidEvent(
            "A video call link must start with https://.",
          );
        }
        if (conference === "LINK" && !conferenceUrl) {
          throw new errors.InvalidEvent("Add the link of the video call.");
        }
        event.conference = conference;
        event.conferenceUrl = conference === "LINK" ? conferenceUrl : null;
        if (input.color !== undefined)
          event.color = input.color?.trim() || null;
        if (input.title !== undefined && input.title !== null) {
          event.title = clean(input.title) || "Untitled";
        }
        if (input.description !== undefined)
          event.description = input.description?.trim() || null;
        if (input.location !== undefined)
          event.location = input.location?.trim() || null;
        if (input.startAt !== undefined && input.startAt !== null) {
          event.startAt = new Date(input.startAt).toISOString();
        }
        if (input.endAt !== undefined && input.endAt !== null) {
          event.endAt = new Date(input.endAt).toISOString();
        }
        if (input.allDay !== undefined && input.allDay !== null)
          event.allDay = input.allDay;
        if (input.timezone !== undefined)
          event.timezone = input.timezone?.trim() || state.timezone;
        if (input.roomId !== undefined) event.roomId = input.roomId || null;
        if (input.attendees !== undefined && input.attendees !== null) {
          event.attendees = normalizeAttendees(
            state.members.map((member) => member.id),
            input.attendees,
            event.createdBy,
            errors,
          );
        }
        if (input.recurrence !== undefined)
          event.recurrence = input.recurrence ?? null;
        if (input.recurrenceUntil !== undefined) {
          event.recurrenceUntil = input.recurrenceUntil ?? null;
        }
        if (!event.recurrence) event.recurrenceUntil = null;
        event.updatedAt = input.updatedAt;
      },
    }),

    setEventStatus: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          status: ph.ref(EventStatus, { required: true }),
          updatedAt: ph.DateTime({ required: true }),
        },
      }),
      errors: [MissingEvent],
      reduce(state, input, { errors }) {
        const event = state.events.find((item) => item.id === input.id);
        if (!event)
          throw new errors.MissingEvent(`No event has id ${input.id}.`);
        event.status = input.status;
        event.updatedAt = input.updatedAt;
      },
    }),

    rsvp: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          attendeeId: ph.String({ required: true }),
          response: ph.ref(AttendeeResponse, { required: true }),
          updatedAt: ph.DateTime({ required: true }),
        },
      }),
      errors: [MissingEvent, MissingMember],
      reduce(state, input, { errors }) {
        const event = state.events.find((item) => item.id === input.id);
        if (!event)
          throw new errors.MissingEvent(`No event has id ${input.id}.`);
        const member = state.members.find(
          (item) => item.id === input.attendeeId,
        );
        if (!member)
          throw new errors.MissingMember(
            `No member has id ${input.attendeeId}.`,
          );
        const existing = event.attendees.find((item) => item.id === member.id);
        if (existing) {
          existing.response = input.response;
        } else if (event.attendees.length < MAX_ATTENDEES) {
          event.attendees.push({
            id: member.id,
            name: member.name,
            email: member.email ?? null,
            response: input.response,
          });
        }
        event.updatedAt = input.updatedAt;
      },
    }),

    setReminder: global({
      input: ph.input({
        fields: {
          eventId: ph.OID({ required: true }),
          /** Null removes the reminder. */
          minutesBefore: ph.Int(),
          updatedAt: ph.DateTime({ required: true }),
        },
      }),
      errors: [MissingEvent, InvalidEvent],
      reduce(state, input, { errors }) {
        const event = state.events.find((item) => item.id === input.eventId);
        if (!event)
          throw new errors.MissingEvent(`No event has id ${input.eventId}.`);
        if (input.minutesBefore == null) {
          event.reminders = [];
          event.updatedAt = input.updatedAt;
          return;
        }
        if (input.minutesBefore < 0 || input.minutesBefore > 10_080) {
          throw new errors.InvalidEvent(
            "Reminders are between 0 and 10,080 minutes before.",
          );
        }
        event.reminders = [
          { id: "default", minutesBefore: input.minutesBefore },
        ];
        event.updatedAt = input.updatedAt;
      },
    }),

    removeEvent: global({
      input: ph.input({ fields: { id: ph.OID({ required: true }) } }),
      errors: [MissingEvent],
      reduce(state, input, { errors }) {
        const index = state.events.findIndex((item) => item.id === input.id);
        if (index === -1)
          throw new errors.MissingEvent(`No event has id ${input.id}.`);
        state.events.splice(index, 1);
      },
    }),
  }),
});

type AttendeeState = {
  id: string;
  name: string;
  email: string | null;
  response: "YES" | "NO" | "MAYBE" | null;
};

/**
 * Members keep their id. People outside the calendar are invited by email and
 * get the id `mailto:<email>` until they join. Anyone else is dropped.
 */
function normalizeAttendees(
  memberIds: string[],
  attendees: Array<{
    id: string;
    name: string;
    email?: string | null | undefined;
    response?: "YES" | "NO" | "MAYBE" | null | undefined;
  }>,
  createdBy: string,
  errors: { InvalidAttendees: new (message: string) => Error },
): AttendeeState[] {
  const seen = new Set<string>();
  const result: AttendeeState[] = [];
  for (const attendee of attendees) {
    const known = memberIds.includes(attendee.id) || attendee.id === createdBy;
    const email = attendee.email?.trim().toLowerCase() || null;
    if (!known && (!email || !isEmail(email))) continue;
    const id = known ? attendee.id : `mailto:${email}`;
    if (seen.has(id)) continue;
    seen.add(id);
    if (result.length >= MAX_ATTENDEES) {
      throw new errors.InvalidAttendees(
        `At most ${MAX_ATTENDEES} attendees fit in an event.`,
      );
    }
    result.push({
      id,
      name: clean(attendee.name) || email || "Guest",
      email,
      response: attendee.response ?? null,
    });
  }
  return result;
}
