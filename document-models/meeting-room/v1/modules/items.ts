/**
 * The Meeting Room item operations. Each one declares its input and its
 * errors and changes the state in place. The action types, action creators and
 * stored schema derive from these declarations.
 */
import { ph } from "document-model";
import { meetingRoomModel, RoomKind } from "../definition.js";
import {
  DuplicateMember,
  InvalidChat,
  InvalidTitle,
  MissingChat,
  RoomEnded,
  RoomLocked,
} from "../errors.js";

const clean = (value: string): string => value.trim().replace(/\s+/g, " ");

export const meetingRoomItems = meetingRoomModel.module("room", {
  operations: ({ global }) => ({
    setUpRoom: global({
      input: ph.input({
        fields: {
          title: ph.String({ required: true }),
          purpose: ph.String(),
          calendarId: ph.PHID(),
          eventId: ph.OID(),
          kind: ph.ref(RoomKind, { required: true }),
          hostId: ph.String(),
          locked: ph.Boolean({ required: true }),
          recording: ph.Boolean({ required: true }),
          allowGuests: ph.Boolean({ required: true }),
        },
      }),
      errors: [InvalidTitle],
      reduce(state, input, { errors }) {
        const title = clean(input.title).slice(0, 120);
        if (!title) throw new errors.InvalidTitle("A room needs a title.");
        state.title = title;
        state.purpose = input.purpose?.trim() || null;
        state.calendarId = input.calendarId || null;
        state.eventId = input.eventId || null;
        state.kind = input.kind;
        state.hostId = input.hostId || null;
        state.locked = input.locked;
        state.recording = input.recording;
        state.allowGuests = input.allowGuests;
      },
    }),

    updateRoom: global({
      input: ph.input({
        fields: {
          title: ph.String(),
          purpose: ph.String(),
          kind: ph.ref(RoomKind),
          locked: ph.Boolean(),
          recording: ph.Boolean(),
          allowGuests: ph.Boolean(),
        },
      }),
      errors: [InvalidTitle],
      reduce(state, input, { errors }) {
        if (input.title !== undefined && input.title !== null) {
          const title = clean(input.title).slice(0, 120);
          if (!title) throw new errors.InvalidTitle("A room needs a title.");
          state.title = title;
        }
        if (input.purpose !== undefined)
          state.purpose = input.purpose?.trim() || null;
        if (input.kind !== undefined && input.kind !== null)
          state.kind = input.kind;
        if (input.locked !== undefined && input.locked !== null)
          state.locked = input.locked;
        if (input.recording !== undefined && input.recording !== null)
          state.recording = input.recording;
        if (input.allowGuests !== undefined && input.allowGuests !== null)
          state.allowGuests = input.allowGuests;
      },
    }),

    startRoom: global({
      input: ph.input({
        fields: {
          startedBy: ph.String({ required: true }),
          startedAt: ph.DateTime({ required: true }),
        },
      }),
      errors: [],
      reduce(state, input) {
        state.startedBy = input.startedBy;
        state.startedAt = input.startedAt;
        state.endedAt = null;
      },
    }),

    endRoom: global({
      input: ph.input({ fields: { endedAt: ph.DateTime({ required: true }) } }),
      errors: [],
      reduce(state, input) {
        state.endedAt = input.endedAt;
        state.locked = false;
        state.members = [];
        state.raisedHands = [];
      },
    }),

    joinRoom: global({
      input: ph.input({
        fields: {
          id: ph.String({ required: true }),
          name: ph.String({ required: true }),
          role: ph.String({ required: true }),
          canVideo: ph.Boolean({ required: true }),
          canScreen: ph.Boolean({ required: true }),
          canRecord: ph.Boolean({ required: true }),
          joinedAt: ph.DateTime({ required: true }),
        },
      }),
      errors: [RoomEnded, RoomLocked, DuplicateMember, InvalidTitle],
      reduce(state, input, { errors }) {
        if (state.endedAt) throw new errors.RoomEnded("The room has ended.");
        if (
          state.locked &&
          !state.members.some((member) => member.id === input.id)
        ) {
          throw new errors.RoomLocked("The room is locked.");
        }
        if (state.members.some((member) => member.id === input.id)) {
          throw new errors.DuplicateMember("They are in the room already.");
        }
        const name = clean(input.name).slice(0, 80);
        if (!name) throw new errors.InvalidTitle("A participant needs a name.");
        state.members.push({
          id: input.id,
          name,
          role: input.role,
          canVideo: input.canVideo,
          canScreen: input.canScreen,
          canRecord: input.canRecord,
        });
        if (!state.startedBy) {
          state.startedBy = input.id;
          state.startedAt = input.joinedAt;
        }
      },
    }),

    leaveRoom: global({
      input: ph.input({ fields: { id: ph.String({ required: true }) } }),
      errors: [RoomEnded],
      reduce(state, input, { errors }) {
        const index = state.members.findIndex(
          (member) => member.id === input.id,
        );
        if (index === -1)
          throw new errors.RoomEnded(`No member has id ${input.id}.`);
        state.members.splice(index, 1);
        state.raisedHands = state.raisedHands.filter((id) => id !== input.id);
      },
    }),

    raiseHand: global({
      input: ph.input({ fields: { id: ph.String({ required: true }) } }),
      errors: [RoomEnded],
      reduce(state, input, { errors }) {
        if (!state.members.some((member) => member.id === input.id)) {
          throw new errors.RoomEnded(`No member has id ${input.id}.`);
        }
        if (!state.raisedHands.includes(input.id))
          state.raisedHands.push(input.id);
      },
    }),

    lowerHand: global({
      input: ph.input({ fields: { id: ph.String({ required: true }) } }),
      errors: [],
      reduce(state, input) {
        state.raisedHands = state.raisedHands.filter((id) => id !== input.id);
      },
    }),

    addChatLine: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          authorId: ph.String({ required: true }),
          authorName: ph.String({ required: true }),
          text: ph.String({ required: true }),
          at: ph.DateTime({ required: true }),
        },
      }),
      errors: [InvalidChat, RoomEnded],
      reduce(state, input, { errors }) {
        if (state.endedAt) throw new errors.RoomEnded("The room has ended.");
        if (!input.text.trim()) {
          throw new errors.InvalidChat("A chat line needs text.");
        }
        if (!state.members.some((member) => member.id === input.authorId)) {
          throw new errors.InvalidChat("The author is not in the room.");
        }
        if (state.chat.some((line) => line.id === input.id)) {
          throw new errors.InvalidChat("That chat line already exists.");
        }
        state.chat.push({
          id: input.id,
          authorId: input.authorId,
          authorName: input.authorName,
          text: input.text.trim().slice(0, 2000),
          at: input.at,
        });
      },
    }),

    removeChatLine: global({
      input: ph.input({ fields: { id: ph.OID({ required: true }) } }),
      errors: [MissingChat],
      reduce(state, input, { errors }) {
        const index = state.chat.findIndex((line) => line.id === input.id);
        if (index === -1)
          throw new errors.MissingChat(`No chat line has id ${input.id}.`);
        state.chat.splice(index, 1);
      },
    }),
  }),
});
