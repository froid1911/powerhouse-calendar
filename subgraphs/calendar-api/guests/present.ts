/** Which guests are there right now, waiting or in the call. */
import { isWallet } from "../../../lib/address.js";
import { isCallId } from "../livekit.js";
import { stateOf } from "./store.js";
import type { GuestVisit } from "./tables.js";

/** Whoever waits asks every 3 seconds. After so long they aren't waiting. */
const WAITS_FOR = 15_000;
/** How long somebody who was just let in may take to come in. */
const COMES_IN = 60_000;

export const isWaiting = (visit: GuestVisit, now: number) =>
  visit.state === "WAITING" && now - Date.parse(visit.seen_at) < WAITS_FOR;

/** `identities` is who LiveKit has in the room, or null when it can't say. */
export const isInside = (
  visit: GuestVisit,
  identities: readonly string[] | null,
  now: number,
) =>
  stateOf(visit, now) === "IN" &&
  (!identities ||
    identities.includes(visit.id) ||
    now - Date.parse(visit.let_in_at ?? "") < COMES_IN);

/** Members by their call id, or by their address if they came with 1.0.9. */
export const isTeam = (identity: string) =>
  isCallId(identity) || isWallet(identity);
