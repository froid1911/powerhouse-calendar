import { createHmac } from "node:crypto";

type Grant = Record<string, string | boolean>;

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
 * Calls LiveKit's room service. The room document already holds the decision,
 * so a LiveKit that can't be reached is logged and doesn't fail the request.
 */
async function roomService(
  method: "RemoveParticipant" | "DeleteRoom" | "ListParticipants",
  room: string,
  body: Record<string, string>,
): Promise<unknown> {
  const config = liveKitConfig();
  if (!config.url || !config.apiKey || !config.apiSecret) return null;
  const token = signToken({
    apiKey: config.apiKey,
    apiSecret: config.apiSecret,
    identity: "calendar-api",
    expiresInSeconds: 60,
    video: { room, roomAdmin: true, roomCreate: true },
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

export async function removeFromCall(
  room: string,
  identity: string,
): Promise<void> {
  await roomService("RemoveParticipant", room, { room, identity });
}

/**
 * The ids of the people in the call right now, or null when LiveKit can't say.
 * The room document can't know about a laptop that was closed during a call.
 */
export async function idsInCall(room: string): Promise<Set<string> | null> {
  const answer = (await roomService("ListParticipants", room, { room })) as {
    participants?: Array<{ identity?: string }>;
  } | null;
  if (!answer) return null;
  return new Set(
    (answer.participants ?? []).map(
      (participant) => participant.identity ?? "",
    ),
  );
}

export async function endCall(room: string): Promise<void> {
  await roomService("DeleteRoom", room, { room });
}
