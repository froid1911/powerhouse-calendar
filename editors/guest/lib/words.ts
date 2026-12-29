/** What the guests' page says: its messages, its problems and its titles. */
import type { IconName } from "../../calendar/components/icons.js";
import type { Card, Mine } from "./guest-api.js";
import type { View, VisitState } from "./visit.js";

const ASK_THEM = "write to the person who invited you";

export type Message = {
  icon: IconName;
  title: string;
  text: string;
  /** What they can do about it here. */
  action?: "ask" | "enter";
};

/** Null for the views that have more to them than a message. */
export function messageOfView(view: View): Message | null {
  switch (view.at) {
    case "closed": {
      if (view.why === "LOCKED")
        return {
          icon: "lock",
          title: "The meeting is locked",
          text: "Nobody else can come in right now. Keep this page open: it goes on by itself when the team opens the meeting.",
        };
      return view.wasIn
        ? {
            icon: "check",
            title: "The meeting has ended",
            text: "The team ended the call for everybody. You can close this page.",
          }
        : {
            icon: "clock",
            title: "This meeting is over",
            text: `If you expected another one, ${ASK_THEM}.`,
          };
    }
    case "left":
      switch (view.why) {
        case "YOU":
          return {
            icon: "check",
            title: "You left the meeting",
            text: "You can close this page.",
            action: "ask",
          };
        case "TEAM":
          return {
            icon: "people",
            title: "The team has left the call",
            text: "Guests can't stay on their own. If the team comes back, you can ask again.",
            action: "ask",
          };
        case "ELSEWHERE":
          return {
            icon: "screen",
            title: "You joined in another window",
            text: "The call goes on there.",
            action: "enter",
          };
        default:
          return {
            icon: "signal",
            title: "The connection was lost",
            text: "Check your internet, then join again. Nobody has to let you in a second time.",
            action: "enter",
          };
      }
    case "shut":
      switch (view.why) {
        case "REFUSED":
          return {
            icon: "close",
            title: "The team didn't let you in",
            text: `If you think that's a mistake, ${ASK_THEM}.`,
          };
        case "REMOVED":
          return {
            icon: "close",
            title: "The team removed you from the call",
            text: `You can't come back to this one. If you think that's a mistake, ${ASK_THEM}.`,
          };
        default:
          return {
            icon: "link",
            title: "This link doesn't work",
            text: "Maybe a part of it is missing, or the team has stopped it. Ask the person who invited you for a new one.",
          };
      }
    default:
      return null;
  }
}

/** Above their answer: what they said, or that it counts for an old time. */
export function answerTitle({ name, answer, isOld }: Mine): string {
  if (isOld)
    return answer === "NO"
      ? "The time has changed. Are you coming now?"
      : "The time has changed. Are you still coming?";
  if (answer === "YES") return `You're coming, ${name}`;
  return answer === "NO" ? "You said no" : "You said maybe";
}

/** How long the server keeps the name of whoever answers. */
export function keptFor({ repeats }: Pick<Card, "repeats">): string {
  if (!repeats) return "Your name is deleted 7 days after the meeting.";
  return repeats.until
    ? "Your name is deleted 7 days after the last meeting."
    : "Your name is deleted 7 days after the last meeting you opened this link for.";
}

export const PROBLEMS: Record<NonNullable<VisitState["problem"]>, string> = {
  NAME: "Type your name first.",
  SLOW_DOWN: "That was too often. Wait a few minutes, then try again.",
  FULL: "Many people are waiting already. Try again in a moment.",
  TOO_MANY:
    "This invitation has too many answers. Write to the person who invited you.",
  NO_ANSWER: "No connection. Check your internet, then try again.",
};

/** The title of the tab. It is all that somebody in another tab sees. */
export function tabTitle(view: View, isHidden: boolean): string {
  const message = messageOfView(view)?.title;
  if (message) return message;
  const meeting = "card" in view ? view.card.title : "";
  switch (view.at) {
    case "invited":
      return `Invitation: ${meeting}`;
    case "waiting":
      return `Waiting… ${meeting}`;
    case "call":
      return isHidden ? `● You're in the call: ${meeting}` : meeting;
    default:
      return meeting ? `Join: ${meeting}` : "Join the call";
  }
}
