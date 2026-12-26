/**
 * Version 1 of the Meeting Room document model: its metadata, state types
 * and initial state. Codegen writes this file once and never regenerates it.
 */
import { defineDocumentModel, ph } from "document-model";

export const RoomKind = ph.enum("RoomKind", {
  values: ["MEET", "WEBINAR", "PHONE"],
});

export const RoomMember = ph.object("RoomMember", {
  fields: {
    id: ph.String({ required: true }),
    name: ph.String({ required: true }),
    role: ph.String({ required: true }),
    canVideo: ph.Boolean({ required: true }),
    canScreen: ph.Boolean({ required: true }),
    canRecord: ph.Boolean({ required: true }),
  },
});

export const RoomChatLine = ph.object("RoomChatLine", {
  fields: {
    id: ph.OID({ required: true }),
    authorId: ph.String({ required: true }),
    authorName: ph.String({ required: true }),
    text: ph.String({ required: true }),
    at: ph.DateTime({ required: true }),
  },
});

export const meetingRoomModel = defineDocumentModel({
  id: "calendar/meeting-room",
  name: "Meeting Room",
  description:
    "A standalone or event-linked live meeting room with participants, chat lines, hand raising, and call settings.",
  extension: ".room",
  version: 1,
  author: {
    name: "powerhouse-calendar",
    website: null,
  },
  scopes: {
    global: {
      schema: ph.object("MeetingRoomState", {
        fields: {
          title: ph.String({ required: true }),
          purpose: ph.String(),
          calendarId: ph.PHID(),
          eventId: ph.OID(),
          kind: ph.ref(RoomKind, { required: true }),
          /** Who may lock the room, remove people and end the call for everyone. */
          hostId: ph.String(),
          startedBy: ph.String(),
          startedAt: ph.DateTime(),
          endedAt: ph.DateTime(),
          locked: ph.Boolean({ required: true }),
          recording: ph.Boolean({ required: true }),
          allowGuests: ph.Boolean({ required: true }),
          members: ph.list(ph.ref(RoomMember, { required: true }), {
            required: true,
          }),
          chat: ph.list(ph.ref(RoomChatLine, { required: true }), {
            required: true,
          }),
          raisedHands: ph.list(ph.String({ required: true }), {
            required: true,
          }),
        },
      }),
      initialValue: {
        title: "",
        purpose: null,
        calendarId: null,
        eventId: null,
        kind: "MEET",
        hostId: null,
        startedBy: null,
        startedAt: null,
        endedAt: null,
        locked: false,
        recording: false,
        allowGuests: true,
        members: [],
        chat: [],
        raisedHands: [],
      },
    },
  },
});
