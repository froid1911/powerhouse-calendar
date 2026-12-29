/** What a meeting needs from the page it is on, and no more. */
import type {
  CalendarApi,
  CalendarFeatures,
  CalendarMember,
  CalendarRoom,
} from "./api.js";
import type { Identity } from "./identity.js";
import type { Calendar } from "./use-calendar.js";
import type { GuestLinkApi, GuestLinkControls } from "./use-guest-link.js";

/** The calls a meeting makes. */
export type MeetingApi = GuestLinkApi &
  Pick<
    CalendarApi,
    | "getRoom"
    | "joinRoom"
    | "mayJoin"
    | "leaveRoom"
    | "endRoom"
    | "updateRoom"
    | "removeFromRoom"
    | "sendRoomChat"
    | "setHand"
    | "answerGuest"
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
  | "id"
  | "title"
  | "hostId"
  | "locked"
  | "allowGuests"
  | "raisedHands"
  | "chat"
  | "guests"
>;

/** What everybody in a call can do. Each says why it didn't work, or null. */
export type CallActions = {
  sendChat: (text: string) => Promise<string | null>;
  setHand: (raised: boolean) => Promise<string | null>;
  /** Letters in one message. */
  longest: number;
};

/** What only the team can do. A guest's page hasn't got it. */
export type TeamActions = {
  /** The link for people with an account. */
  link: string;
  copyLink: () => void;
  /** Null for whoever may not invite. */
  guestLink: GuestLinkControls | null;
  answer: (guestId: string, letIn: boolean) => Promise<boolean>;
  remove: (id: string) => void;
  lowerHand: (id: string) => void;
  lock: (locked: boolean) => void;
  allowGuests: (allowed: boolean) => void;
};
