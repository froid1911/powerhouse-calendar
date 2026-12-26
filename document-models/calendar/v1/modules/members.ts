/**
 * Calendar members and roles. The first member to join becomes the owner.
 */
import { ph } from "document-model";
import { calendarModel, CalendarMemberRole } from "../definition.js";
import {
  DuplicateMember,
  MissingMember,
  InvalidName,
  OwnerRequired,
} from "../errors.js";

export const calendarMembers = calendarModel.module("members", {
  operations: ({ global }) => ({
    addMember: global({
      input: ph.input({
        fields: {
          id: ph.String({ required: true }),
          name: ph.String({ required: true }),
          role: ph.ref(CalendarMemberRole, { required: true }),
          email: ph.String(),
          avatarColor: ph.String(),
          joinedAt: ph.DateTime({ required: true }),
        },
      }),
      errors: [DuplicateMember, InvalidName],
      reduce(state, input, { errors }) {
        if (state.members.some((member) => member.id === input.id)) {
          throw new errors.DuplicateMember(
            `Member ${input.id} already exists.`,
          );
        }
        const name = clean(input.name);
        if (!name) throw new errors.InvalidName("A member needs a name.");
        const role = state.members.length === 0 ? "OWNER" : input.role;
        state.members.push({
          id: input.id,
          name,
          role,
          email: email(input.email),
          avatarColor: input.avatarColor?.trim() || null,
          joinedAt: input.joinedAt,
        });
        linkInvitations(state, input.id);
      },
    }),

    updateMember: global({
      input: ph.input({
        fields: {
          id: ph.String({ required: true }),
          name: ph.String(),
          email: ph.String(),
          avatarColor: ph.String(),
        },
      }),
      errors: [MissingMember, InvalidName],
      reduce(state, input, { errors }) {
        const member = state.members.find((item) => item.id === input.id);
        if (!member)
          throw new errors.MissingMember(`No member has id ${input.id}.`);
        if (input.name != null) {
          const name = clean(input.name);
          if (!name) throw new errors.InvalidName("A member needs a name.");
          member.name = name;
        }
        if (input.email !== undefined) member.email = email(input.email);
        if (input.avatarColor !== undefined) {
          member.avatarColor = input.avatarColor?.trim() || null;
        }
        linkInvitations(state, input.id);
      },
    }),

    removeMember: global({
      input: ph.input({ fields: { id: ph.String({ required: true }) } }),
      errors: [MissingMember, OwnerRequired],
      reduce(state, input, { errors }) {
        const index = state.members.findIndex(
          (member) => member.id === input.id,
        );
        if (index === -1) {
          throw new errors.MissingMember(`No member has id ${input.id}.`);
        }
        const wasOwner = state.members[index].role === "OWNER";
        state.members.splice(index, 1);
        if (
          wasOwner &&
          state.members.length > 0 &&
          !state.members.some((member) => member.role === "OWNER")
        ) {
          state.members[0].role = "OWNER";
        }
        for (const event of state.events) {
          event.attendees = event.attendees.filter(
            (attendee) => attendee.id !== input.id,
          );
        }
      },
    }),

    setMemberRole: global({
      input: ph.input({
        fields: {
          id: ph.String({ required: true }),
          role: ph.ref(CalendarMemberRole, { required: true }),
        },
      }),
      errors: [MissingMember, OwnerRequired],
      reduce(state, input, { errors }) {
        const member = state.members.find((item) => item.id === input.id);
        if (!member)
          throw new errors.MissingMember(`No member has id ${input.id}.`);
        if (member.role === "OWNER" && input.role !== "OWNER") {
          const otherOwner = state.members.find(
            (item) => item.id !== input.id && item.role === "OWNER",
          );
          if (!otherOwner) {
            throw new errors.OwnerRequired("The calendar needs an owner.");
          }
        }
        member.role = input.role;
      },
    }),
  }),
});

function clean(value: string): string {
  return value.trim().replace(/\s+/g, " ").slice(0, 80);
}

function email(value: string | null | undefined): string | null {
  return value?.trim().toLowerCase().slice(0, 254) || null;
}

/**
 * Turns email invitations into the member's own once they join with that
 * address, and keeps their name and email current on every event.
 */
function linkInvitations(
  state: {
    members: Array<{ id: string; name: string; email?: string | null }>;
    events: Array<{
      attendees: Array<{ id: string; name: string; email?: string | null }>;
    }>;
  },
  memberId: string,
): void {
  const member = state.members.find((item) => item.id === memberId);
  if (!member) return;
  const invitedAs = member.email ? `mailto:${member.email}` : null;
  for (const event of state.events) {
    const own = event.attendees.find((attendee) => attendee.id === member.id);
    const invited = event.attendees.find(
      (attendee) => attendee.id === invitedAs,
    );
    if (own && invited) {
      event.attendees.splice(event.attendees.indexOf(invited), 1);
    }
    const attendee = own ?? invited;
    if (!attendee) continue;
    attendee.id = member.id;
    attendee.name = member.name;
    attendee.email = member.email ?? null;
  }
}
