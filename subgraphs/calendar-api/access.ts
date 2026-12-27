import { ForbiddenError, type Context } from "@powerhousedao/reactor-api";
import { findById, sameId } from "../../lib/address.js";
import { can, type CalendarRole, type RoleAction } from "../../lib/schedule.js";

export type Member = { id: string; name: string; role: CalendarRole };

export function findMember<T extends Member>(
  state: { members: readonly T[] },
  actorId: string,
): T | null {
  return findById(state.members, actorId);
}

const DENIED: Record<RoleAction, string> = {
  manageSettings: "to change this calendar's settings",
  manageMembers: "to manage this calendar's members",
  createEvent: "to create events in this calendar",
  editOwnEvent: "to change this event",
  editAnyEvent: "to change this event",
  joinRoom: "to join this meeting",
  startRoom: "to control this meeting",
  recordRoom: "to record this meeting",
  rsvp: "to answer this invitation",
  chat: "to write in this meeting",
};

export function assertMemberAction(
  member: Member | null,
  action: RoleAction,
  own = false,
): asserts member is Member {
  if (member && can(member.role, action, own)) return;
  throw new ForbiddenError(DENIED[action]);
}

/** Owners and admins change any event, members the ones they created. */
export function assertCanEditEvent(
  member: Member | null,
  event: { createdBy: string },
): asserts member is Member {
  if (member && can(member.role, "editAnyEvent", false)) return;
  assertMemberAction(
    member,
    "editOwnEvent",
    sameId(event.createdBy, member?.id),
  );
}

/**
 * Who is calling. A Switchboard that checks tokens uses the signed-in address
 * and ignores the claimed id. An open Switchboard has only the claimed id.
 */
export function actorId(
  ctx: Context,
  claimed: string | null | undefined,
  checksIdentity: boolean,
): string {
  if (ctx.user?.address) return ctx.user.address;
  return checksIdentity ? "" : (claimed?.trim() ?? "");
}
