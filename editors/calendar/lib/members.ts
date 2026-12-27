/** What the reader is told after adding or removing somebody. */
import type { MemberAccess } from "./api.js";

const ASK = "Ask somebody who manages this drive to";

export function addedText(name: string, access: MemberAccess | null): string {
  return access === "NEEDS_ACCESS"
    ? `${name} is a member, but can't open the calendar yet. ${ASK} give them access.`
    : `${name} is a member and can open the calendar.`;
}

/** Null when there is nothing left to say: they are gone from the list. */
export function removedText(
  name: string,
  access: MemberAccess | null,
): string | null {
  switch (access) {
    case "KEEPS_ACCESS":
      return `${name} is no longer a member, but can still open the calendar. ${ASK} take their access away.`;
    case "MANAGES_DRIVE":
      return `${name} is no longer a member, but manages this drive and can still open the calendar.`;
    case "OPEN":
      return `${name} is no longer a member. This drive is open to everyone, so they can join again.`;
    default:
      return null;
  }
}
