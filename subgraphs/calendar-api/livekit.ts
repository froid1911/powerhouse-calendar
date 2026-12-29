import { createHmac } from "node:crypto";
import { isWallet, sameId } from "../../lib/address.js";
import { isGuest, NEWS_TOPIC } from "../../lib/call-guests.js";

type Grant = Record<string, string | boolean | readonly string[]>;

/** A LiveKit access token: a JWT signed with HS256. */
function signToken(args: {
  apiKey: string;
  apiSecret: string;
  identity: string;
  name?: string;
  video: Grant;
  expiresInSeconds: number;
}): string {
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const data = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({
    sub: args.identity,
    ...(args.name ? { name: args.name } : {}),
    iss: args.apiKey,
    nbf: now - 10,
    iat: now,
    exp: now + args.expiresInSeconds,
    video: args.video,
  })}`;
  const signature = createHmac("sha256", args.apiSecret)
    .update(data)
    .digest("base64url");
  return `${data}.${signature}`;
}

/** A pass that lets one participant into one room. */
export function signLiveKitToken(args: {
  apiKey: string;
  apiSecret: string;
  identity: string;
  name: string;
  room: string;
  canPublish: boolean;
  canPublishData?: boolean;
  expiresInSeconds?: number;
}): string {
  return signToken({
    apiKey: args.apiKey,
    apiSecret: args.apiSecret,
    identity: args.identity,
    name: args.name,
    expiresInSeconds: args.expiresInSeconds ?? 300,
    video: {
      room: args.room,
      roomJoin: true,
      canPublish: args.canPublish,
      canSubscribe: true,
      canPublishData: args.canPublishData ?? true,
    },
  });
}

/** A guest's pass: one room, and only what a guest does there. */
export function signGuestPass(args: {
  apiKey: string;
  apiSecret: string;
  identity: string;
  name: string;
  room: string;
  expiresInSeconds: number;
}): string {
  const { room, ...who } = args;
  return signToken({
    ...who,
    video: {
      room,
      roomJoin: true,
      canSubscribe: true,
      canPublish: true,
      canPublishSources: [
        "microphone",
        "camera",
        "screen_share",
        "screen_share_audio",
      ],
      canPublishData: true,
      // They could take another name, such as a member's.
      canUpdateOwnMetadata: false,
      hidden: false,
      roomAdmin: false,
    },
  });
}

export type LiveKitConfig = {
  url: string | null;
  apiKey: string | null;
  apiSecret: string | null;
  enabled: boolean;
};

export function liveKitConfig(): LiveKitConfig {
  const url = process.env.LIVEKIT_URL?.trim() || null;
  const apiKey = process.env.LIVEKIT_API_KEY?.trim() || null;
  const apiSecret = process.env.LIVEKIT_API_SECRET?.trim() || null;
  return {
    url,
    apiKey,
    apiSecret,
    enabled: Boolean(url && apiKey && apiSecret),
  };
}

/**
 * What LiveKit calls a person. It tells everybody in a call the identities of
 * the others, so a wallet address may not be one. Each meeting has ids of its
 * own, and only whoever may read the meeting learns whose they are.
 */
export function callId(room: string, personId: string): string {
  const secret = liveKitConfig().apiSecret ?? "";
  const person = isWallet(personId) ? personId.toLowerCase() : personId;
  const seal = createHmac("sha256", secret)
    .update(`calendar call id\n${room}\n${person}`)
    .digest("base64url");
  return `m_${seal.slice(0, 22)}`;
}

export const isCallId = (identity: string) => /^m_[\w-]{22}$/.test(identity);

/** Up to 1.0.9 the identity was the person's own id. Such calls may still run. */
export const isPerson = (identity: string, room: string, personId: string) =>
  sameId(identity, personId) || identity === callId(room, personId);

/**
 * Calls LiveKit's room service. The room document already holds the decision,
 * so a LiveKit that can't be reached is logged and doesn't fail the request.
 */
async function roomService(
  method:
    | "RemoveParticipant"
    | "DeleteRoom"
    | "ListParticipants"
    | "ListRooms"
    | "SendData",
  room: string,
  body: Record<string, string | readonly string[]>,
): Promise<unknown> {
  const config = liveKitConfig();
  if (!config.url || !config.apiKey || !config.apiSecret) return null;
  const token = signToken({
    apiKey: config.apiKey,
    apiSecret: config.apiSecret,
    identity: "calendar-api",
    expiresInSeconds: 60,
    video: { room, roomAdmin: true, roomCreate: true, roomList: true },
  });
  const base = config.url.replace(/^ws/, "http").replace(/\/$/, "");
  try {
    const response = await fetch(
      `${base}/twirp/livekit.RoomService/${method}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(5000),
      },
    );
    if (response.ok) return await response.json();
    // The room or the participant is gone already.
    if (response.status === 404) return {};
    console.warn(
      `[calendar-api] LiveKit ${method} answered ${response.status}`,
    );
  } catch (error) {
    console.warn(`[calendar-api] LiveKit ${method} failed`, error);
  }
  return null;
}

/**
 * Says whether they are gone now. A LiveKit with `token_revocation` also takes
 * back the passes of a guest, up to those of the next seconds: a guest who asks
 * again is somebody new. A member keeps one identity, so theirs stay.
 */
export async function removeFromCall(
  room: string,
  identity: string,
): Promise<boolean> {
  const until = Math.floor(Date.now() / 1000) + 30;
  const answer = await roomService("RemoveParticipant", room, {
    room,
    identity,
    ...(isGuest(identity) ? { revoke_token_ts: String(until) } : {}),
  });
  return answer !== null;
}

/** Puts a person out of `room`, also one who came in with 1.0.9. */
export async function removePersonFromCall(
  room: string,
  roomId: string,
  personId: string,
): Promise<void> {
  await Promise.all(
    [callId(roomId, personId), personId].map((identity) =>
      removeFromCall(room, identity),
    ),
  );
}

/**
 * The identities in the call right now, or null when LiveKit can't say.
 * The room document can't know about a laptop that was closed during a call.
 */
export async function identitiesInCall(room: string): Promise<string[] | null> {
  const answer = (await roomService("ListParticipants", room, { room })) as {
    participants?: Array<{ identity?: string }>;
  } | null;
  if (!answer) return null;
  return (answer.participants ?? []).map(({ identity }) => identity ?? "");
}

export async function endCall(room: string): Promise<void> {
  await roomService("DeleteRoom", room, { room });
}

/** Which of these rooms are there right now. */
export async function openRooms(names: readonly string[]): Promise<string[]> {
  const answer = (await roomService("ListRooms", "", { names })) as {
    rooms?: Array<{ name?: string }>;
  } | null;
  // Looked at again, as all that this gives is closed.
  return names.filter((name) =>
    answer?.rooms?.some((room) => room.name === name),
  );
}

/** Tells these that something changed, and not what: they ask for it. */
export async function sendNews(
  room: string,
  identities: readonly string[],
): Promise<void> {
  await roomService("SendData", room, {
    room,
    data: "",
    kind: "RELIABLE",
    topic: NEWS_TOPIC,
    destination_identities: identities,
  });
}
