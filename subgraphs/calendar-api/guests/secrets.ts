/**
 * What a guest holds: the link, which anybody can pass on, and the keys of
 * their visit and their answer, which stay in their browser. None of them is
 * ever stored or logged.
 */
import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { liveKitConfig } from "../livekit.js";

const LINK = /^([\w-]{16})\.([\w-]{24})$/;
const KEY = /^[\w-]{43}$/;
const VISIT = /^g_[\w-]{22}$/;

const random = (bytes: number) => randomBytes(bytes).toString("base64url");

/** Null where calls aren't set up: then there are no links either. */
function sealOf(id: string): string | null {
  const { enabled, apiSecret } = liveKitConfig();
  if (!enabled || !apiSecret) return null;
  const key = createHmac("sha256", apiSecret)
    .update("calendar guest links")
    .digest();
  return createHmac("sha256", key).update(id).digest("base64url").slice(0, 24);
}

export const newLinkId = () => random(12);
export const newLineId = () => random(16);
export const newAnswerId = () => `a_${random(16)}`;

export function sealLink(id: string): string | null {
  const seal = sealOf(id);
  return seal && `${id}.${seal}`;
}

/**
 * A link's address on the guests' page. The browser keeps what follows the #
 * to itself, so whoever makes a preview of the link never has the seal, and
 * can't come in. The id before it only says which meeting the preview is of.
 */
export function linkPath(page: string, id: string): string | null {
  const link = sealLink(id);
  return link && `${page}?m=${id}#${link}`;
}

/** Whether this has the form of a link's id. */
export const isLinkId = (id: string | null): id is string =>
  id !== null && /^[\w-]{16}$/.test(id);

/** The link's id, when the seal is ours. Asks no database. */
export function openLink(link: unknown): string | null {
  const [, id, seal] = (typeof link === "string" && LINK.exec(link)) || [];
  const right = id ? sealOf(id) : null;
  if (!id || !seal || !right) return null;
  return timingSafeEqual(Buffer.from(seal), Buffer.from(right)) ? id : null;
}

export const newKey = () => random(32);

/** How a key is stored: a copy of the database lets nobody in. */
export function hashKey(key: unknown): string | null {
  if (typeof key !== "string" || !KEY.test(key)) return null;
  return createHash("sha256").update(key).digest("hex");
}

/** A visit's id is also what LiveKit calls the guest; members have `m_…`. */
export const newVisitId = () => `g_${random(16)}`;

export const isGuestId = (identity: string) => VISIT.test(identity);
