/**
 * GraphQL types for the calendar-api subgraph. Prefixing every type with
 * Calendar avoids collisions in Switchboard's supergraph.
 */
import { ph } from "document-model";

export const CalendarMember = ph.object("CalendarMemberDto", {
  fields: {
    id: ph.String({ required: true }),
    name: ph.String({ required: true }),
    role: ph.String({ required: true }),
    email: ph.String(),
    avatarColor: ph.String(),
    joinedAt: ph.String({ required: true }),
  },
});

export const CalendarAvailability = ph.object("CalendarAvailabilityDto", {
  fields: {
    id: ph.String({ required: true }),
    weekday: ph.String({ required: true }),
    startMinutes: ph.Int({ required: true }),
    endMinutes: ph.Int({ required: true }),
    kind: ph.String({ required: true }),
  },
});

export const CalendarReminder = ph.object("CalendarReminderDto", {
  fields: {
    id: ph.String({ required: true }),
    minutesBefore: ph.Int({ required: true }),
  },
});

export const CalendarAttendee = ph.object("CalendarAttendeeDto", {
  fields: {
    id: ph.String({ required: true }),
    name: ph.String({ required: true }),
    email: ph.String(),
    response: ph.String(),
  },
});

export const CalendarEvent = ph.object("CalendarEventDto", {
  fields: {
    id: ph.String({ required: true }),
    title: ph.String({ required: true }),
    description: ph.String(),
    location: ph.String(),
    startAt: ph.String({ required: true }),
    endAt: ph.String({ required: true }),
    allDay: ph.Boolean({ required: true }),
    timezone: ph.String({ required: true }),
    status: ph.String({ required: true }),
    createdBy: ph.String({ required: true }),
    /** ROOM, LINK or NONE. */
    conference: ph.String({ required: true }),
    conferenceUrl: ph.String(),
    roomId: ph.String(),
    color: ph.String(),
    attendees: ph.list(ph.ref(CalendarAttendee, { required: true }), {
      required: true,
    }),
    reminders: ph.list(ph.ref(CalendarReminder), { required: true }),
    recurrence: ph.String(),
    recurrenceUntil: ph.String(),
    updatedAt: ph.String({ required: true }),
  },
});

export const CalendarRoomMember = ph.object("CalendarRoomMemberDto", {
  fields: {
    id: ph.String({ required: true }),
    name: ph.String({ required: true }),
    role: ph.String({ required: true }),
    canVideo: ph.Boolean({ required: true }),
    canScreen: ph.Boolean({ required: true }),
    canRecord: ph.Boolean({ required: true }),
  },
});

export const CalendarRoomChat = ph.object("CalendarRoomChatDto", {
  fields: {
    id: ph.String({ required: true }),
    authorId: ph.String({ required: true }),
    authorName: ph.String({ required: true }),
    text: ph.String({ required: true }),
    at: ph.String({ required: true }),
  },
});

export const CalendarCallId = ph.object("CalendarCallIdDto", {
  fields: {
    /** What LiveKit calls them in this meeting. */
    callId: ph.String({ required: true }),
    id: ph.String({ required: true }),
  },
});

export const CalendarGuest = ph.object("CalendarGuestDto", {
  fields: {
    /** Also what LiveKit calls them. Starts with "g_". */
    id: ph.String({ required: true }),
    name: ph.String({ required: true }),
    /** WAITING or IN. */
    state: ph.String({ required: true }),
    /** Whether the name is like that of somebody from the team. */
    sameName: ph.Boolean({ required: true }),
    /** What they said to the invitation: YES, MAYBE or NO. While they wait. */
    answer: ph.String(),
    /** The name they said it with, where that is another one. */
    answeredAs: ph.String(),
  },
});

export const CalendarGuestAnswer = ph.object("CalendarGuestAnswerDto", {
  fields: {
    id: ph.String({ required: true }),
    name: ph.String({ required: true }),
    /** YES, MAYBE or NO. */
    answer: ph.String({ required: true }),
    /** Whether the name is like that of somebody from the team. */
    sameName: ph.Boolean({ required: true }),
    /** Whether the event had another time when they said it. */
    isOld: ph.Boolean({ required: true }),
  },
});

export const CalendarGuestLink = ph.object("CalendarGuestLinkDto", {
  fields: {
    /** Goes after the address of this Switchboard. */
    path: ph.String({ required: true }),
    madeBy: ph.String({ required: true }),
    madeByName: ph.String({ required: true }),
    madeAt: ph.String({ required: true }),
  },
});

export const CalendarRoom = ph.object("CalendarRoomDto", {
  fields: {
    id: ph.String({ required: true }),
    title: ph.String({ required: true }),
    purpose: ph.String(),
    calendarId: ph.String(),
    eventId: ph.String(),
    kind: ph.String({ required: true }),
    hostId: ph.String(),
    startedBy: ph.String(),
    startedAt: ph.String(),
    endedAt: ph.String(),
    locked: ph.Boolean({ required: true }),
    recording: ph.Boolean({ required: true }),
    allowGuests: ph.Boolean({ required: true }),
    live: ph.Boolean({ required: true }),
    members: ph.list(ph.ref(CalendarRoomMember), { required: true }),
    chat: ph.list(ph.ref(CalendarRoomChat), { required: true }),
    /** By id and by call id: a page of 1.0.9 knows people only as LiveKit does. */
    raisedHands: ph.list(ph.String({ required: true }), { required: true }),
    callIds: ph.list(ph.ref(CalendarCallId, { required: true }), {
      required: true,
    }),
    /** People without an account. Empty for whoever isn't a member. */
    guests: ph.list(ph.ref(CalendarGuest, { required: true }), {
      required: true,
    }),
  },
});

export const CalendarSnapshot = ph.object("CalendarSnapshotDto", {
  fields: {
    driveId: ph.String({ required: true }),
    calendarId: ph.String({ required: true }),
    name: ph.String({ required: true }),
    description: ph.String(),
    timezone: ph.String({ required: true }),
    defaultDurationMinutes: ph.Int({ required: true }),
    members: ph.list(ph.ref(CalendarMember, { required: true }), {
      required: true,
    }),
    availability: ph.list(ph.ref(CalendarAvailability, { required: true }), {
      required: true,
    }),
    events: ph.list(ph.ref(CalendarEvent, { required: true }), {
      required: true,
    }),
    /**
     * What adding or removing a member did to their access to the drive.
     * Added: GIVEN, HAD, NEEDS_ACCESS or OPEN. Removed: TAKEN, KEEPS_ACCESS,
     * MANAGES_DRIVE or OPEN. Null for everything else.
     */
    access: ph.String(),
  },
});

export const CalendarFeatures = ph.object("CalendarFeatures", {
  fields: {
    /** Whether LiveKit credentials are configured on this Switchboard. */
    live: ph.Boolean({ required: true }),
    liveKitUrl: ph.String(),
    /** Whether this host knows signed-in callers. */
    checksIdentity: ph.Boolean({ required: true }),
  },
});

export const CalendarVoicePass = ph.object("CalendarVoicePass", {
  fields: {
    url: ph.String({ required: true }),
    token: ph.String({ required: true }),
    roomId: ph.String({ required: true }),
    canTalk: ph.Boolean({ required: true }),
    expiresInSeconds: ph.Int({ required: true }),
  },
});

export const CalendarEventLine = ph.object("CalendarEventDtoLine", {
  fields: {
    kind: ph.String({ required: true }),
    driveId: ph.String(),
    calendarId: ph.String(),
    roomId: ph.String(),
    at: ph.String({ required: true }),
  },
});
