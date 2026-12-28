/** What a meeting needs from the page it is on, and no more. */
import type {
  CalendarApi,
  CalendarFeatures,
  CalendarMember,
  CalendarRoom,
} from "./api.js";
import type { Identity } from "./identity.js";
import type { Calendar } from "./use-calendar.js";

/** The calls a meeting makes. */
export type MeetingApi = Pick<
  CalendarApi,
  | "getRoom"
  | "joinRoom"
  | "leaveRoom"
  | "endRoom"
  | "updateRoom"
  | "removeFromRoom"
  | "sendRoomChat"
  | "setHand"
  | "voicePass"
  | "subscribe"
>;

export type MeetingHost = Pick<Calendar, "notify" | "meetingLink"> & {
  api: MeetingApi | null;
  identity: Pick<Identity, "id" | "name">;
  me: Pick<CalendarMember, "name" | "role"> | null;
  features: Pick<CalendarFeatures, "live"> | null;
};

/** What is shown of a room during the call. A guest's page has no more. */
export type RoomInCall = Pick<
  CalendarRoom,
  "id" | "title" | "hostId" | "locked" | "allowGuests" | "raisedHands" | "chat"
>;
