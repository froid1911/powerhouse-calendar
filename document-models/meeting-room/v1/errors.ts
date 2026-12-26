/**
 * The errors the Meeting Room operations declare. An error's code derives
 * from its name: DuplicateItem has the code DUPLICATE_ITEM. Codegen writes this
 * file once and never regenerates it.
 */
import { ph } from "document-model";

export const InvalidTitle = ph.error("InvalidTitle", {
  description: "A room needs a title of at most 120 characters.",
});

export const MissingMember = ph.error("MissingMember", {
  description: "No room member has the given id.",
});

export const DuplicateMember = ph.error("DuplicateMember", {
  description: "A member with this id is already in the room.",
});

export const RoomLocked = ph.error("RoomLocked", {
  description: "The room is locked and does not accept new participants.",
});

export const RoomEnded = ph.error("RoomEnded", {
  description: "The room has ended. Start it again before anyone joins.",
});

export const InvalidChat = ph.error("InvalidChat", {
  description: "A chat line needs text and a known author.",
});

export const MissingChat = ph.error("MissingChat", {
  description: "No chat line has the given id.",
});
