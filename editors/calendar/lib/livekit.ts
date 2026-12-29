/**
 * The call this page is in. It lives outside React, so it goes on while the
 * reader looks something up in the calendar.
 */
import type * as LiveKit from "livekit-client";
import type { Participant, Room, VideoTrack } from "livekit-client";
import { isGuest, NEWS_TOPIC, withoutMark } from "../../../lib/call-guests.js";
import { CallCancelled, keepTrying, sleep } from "./connect.js";

import { roomMedia, speakers, type MicReport } from "./call/room-media.js";
import type { Medium, Watch } from "./call/call-watch.js";
import type { Route } from "./call/sound-route.js";
import { voiceOptions } from "./call/voice-options.js";
import { audioCapture, available } from "./call/call-devices.js";

export type Person = {
  id: string;
  name: string;
  isLocal: boolean;
  /** Without an account: anybody can have typed the name. */
  isGuest: boolean;
  micOn: boolean;
  speaking: boolean;
  weakConnection: boolean;
  camera: VideoTrack | null;
  screen: VideoTrack | null;
};

export type Reaction = { key: string; emoji: string; name: string };

/** Why a call stopped without the reader leaving it. */
export type CallEnd = "ended" | "removed" | "elsewhere" | "lost";

export type CallState = {
  status: "idle" | "connecting" | "connected" | "reconnecting";
  /** What is said while another try follows, or null. */
  waiting: string | null;
  /** The room was closed, and the server is asked whether there is another. */
  moving: boolean;
  roomId: string | null;
  title: string;
  people: Person[];
  /** The switches also work while the browser is asking for a device. */
  micOn: boolean;
  cameraOn: boolean;
  screenOn: boolean;
  /** The browser holds back sound until the reader clicks. */
  soundBlocked: boolean;
  reactions: Reaction[];
  end: CallEnd | null;
  mic: MicReport | null;
  micProblem: string | null;
  /** It was on in this call, or they don't want to be told that it's off. */
  micUsed: boolean;
  micWarning: string | null;
  cameraWarning: string | null;
  videoProblem: string | null;
  notice: string | null;
  routes: readonly Route[];
  route: Route | null;
  micHeld: boolean;
  routeProblem: string | null;
  error: string | null;
};

export const REACTIONS = ["👍", "❤️", "👏", "😂", "😮", "🎉"] as const;
const REACTION_TOPIC = "calendar-reaction";
const REACTION_MS = 4000;
/** More in a second from one sender are not looked at. */
const MOST_REACTIONS = 5;

/** How long each try for a new room waits. A call that settled has all again. */
const MOVES = [500, 1500, 4000, 8000];
const SETTLED_MS = 60_000;

const IDLE: CallState = {
  status: "idle",
  waiting: null,
  moving: false,
  roomId: null,
  title: "",
  people: [],
  micOn: false,
  cameraOn: false,
  screenOn: false,
  soundBlocked: false,
  reactions: [],
  end: null,
  mic: null,
  micProblem: null,
  micUsed: false,
  micWarning: null,
  cameraWarning: null,
  videoProblem: null,
  notice: null,
  routes: [],
  route: null,
  micHeld: false,
  routeProblem: null,
  error: null,
};

let state: CallState = IDLE;
let room: Room | null = null;
/** Aborted when the call is left, also while it still connects. */
let leaving = new AbortController();
const listeners = new Set<() => void>();
let media: ReturnType<typeof roomMedia> | undefined;
export const callMedia = () => media;
speakers.onChange(() => {
  void media?.refreshDevices();
});

function set(changes: Partial<CallState>): void {
  state = { ...state, ...changes };
  for (const listener of listeners) listener();
}

export const getCall = () => state;

export function subscribeCall(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The library is large, so only a reader who opens a call loads it. */
export function loadLiveKit(): Promise<typeof LiveKit> {
  return import("livekit-client");
}

/** People by what LiveKit calls them, which says nothing about who they are. */
const memberIds = new Map<string, string>();

/** The meeting's own list of who is who. It can come after they did. */
export function nameCallIds(
  callIds: ReadonlyArray<{ callId: string; id: string }>,
): void {
  const news = callIds.filter(({ callId }) => !memberIds.has(callId));
  for (const { callId, id } of news) memberIds.set(callId, id);
  if (news.length > 0) refresh();
}

function describe(participant: Participant, isLocal: boolean): Person {
  let camera: VideoTrack | null = null;
  let screen: VideoTrack | null = null;
  for (const publication of participant.videoTrackPublications.values()) {
    if (!publication.videoTrack || publication.isMuted) continue;
    if (String(publication.source) === "screen_share")
      screen = publication.videoTrack;
    else camera = publication.videoTrack;
  }
  const { identity, name = "" } = participant;
  return {
    id: memberIds.get(identity) ?? identity,
    name: (isGuest(identity) ? withoutMark(name) : name) || "Guest",
    isLocal,
    isGuest: isGuest(identity),
    micOn: participant.isMicrophoneEnabled,
    speaking: participant.isSpeaking,
    weakConnection: ["poor", "lost"].includes(
      String(participant.connectionQuality),
    ),
    camera,
    screen,
  };
}

function refresh(): void {
  if (!room) return;
  const local = room.localParticipant;
  set({
    people: [
      describe(local, true),
      ...[...room.remoteParticipants.values()]
        .sort(
          (a, b) => (a.joinedAt?.getTime() ?? 0) - (b.joinedAt?.getTime() ?? 0),
        )
        .map((participant) => describe(participant, false)),
    ],
    screenOn: local.isScreenShareEnabled,
    soundBlocked: !room.canPlaybackAudio,
  });
}

function addReaction(emoji: string, name: string): void {
  const key = crypto.randomUUID();
  set({ reactions: [...state.reactions, { key, emoji, name }] });
  setTimeout(
    () =>
      set({ reactions: state.reactions.filter((item) => item.key !== key) }),
    REACTION_MS,
  );
}

function drop() {
  const old = room;
  room = null;
  media?.close();
  media = undefined;
  return old;
}

export type Pass = { url: string; token: string };
export type JoinOptions = {
  /** Each try gets a pass of its own. */
  pass: () => Promise<Pass>;
  roomId: string;
  title: string;
  micOn: boolean;
  cameraOn: boolean;
  /** Somebody without an account, who came with a link. */
  isGuest?: boolean;
  /** Runs when the page closes during the call. */
  onPageClose: () => void;
  /** The server says that something changed. Only guests are told this way. */
  onNews?: () => void;
  /** Whether the server refused the pass for good: the call is over. */
  isOver?: (error: unknown) => boolean;
};

let pageClosed: (() => void) | null = null;
function onPageHide(event: PageTransitionEvent): void {
  if (state.status !== "idle" && !event.persisted) pageClosed?.();
}

export async function connectCall(options: JoinOptions): Promise<void> {
  const closing = leaveCall();
  const left = leaving.signal;
  await closing;
  if (left.aborted) throw new CallCancelled();
  set({
    ...IDLE,
    status: "connecting",
    micOn: options.micOn,
    cameraOn: options.cameraOn,
    roomId: options.roomId,
    title: options.title,
  });
  pageClosed = options.onPageClose;
  window.addEventListener("pagehide", onPageHide);
  const watches: Record<Medium, Watch> = { microphone: {}, camera: {} };
  /** Tries for a new room in a row, and since when the call is connected. */
  let moves = 0;
  let since = 0;
  /** The last try had a pass: what failed after it is not the server. */
  let hasPass = false;
  async function connect() {
    const livekit = await loadLiveKit();
    await keepTrying(
      async () => {
        hasPass = false;
        const pass = await options.pass();
        hasPass = true;
        return pass;
      },
      (pass, open) =>
        openRoom(livekit, pass, open, options, left, watches, reconnect, move),
      {
        left,
        waiting: (waiting) => set({ waiting }),
        isGuest: options.isGuest,
      },
    );
    if (left.aborted || !room) throw new CallCancelled();
    since = Date.now();
    set({ status: "connected", waiting: null, moving: false });
    refresh();
    await media?.start();
  }
  async function reconnect() {
    const old = drop();
    set({
      status: "reconnecting",
      people: [],
      mic: null,
      notice: null,
      screenOn: false,
      routes: [],
      route: null,
      micHeld: false,
      ...(state.screenOn && {
        error: "The connection dropped, so your screen is no longer shared.",
      }),
    });
    await old?.disconnect().catch(() => undefined);
    if (left.aborted) return;
    try {
      await connect();
    } catch {
      if (!left.aborted)
        await drop()
          ?.disconnect()
          .catch(() => undefined);
      if (!left.aborted)
        set({
          ...IDLE,
          roomId: options.roomId,
          title: options.title,
          end: "lost",
        });
    }
  }
  /**
   * The room was closed. That ends the call, or somebody was put out of it and
   * the others go on in a new room. Only the server knows which, so it is asked
   * for a pass once more. An older server closes a room only at the end.
   */
  async function move(wasSharing: boolean) {
    drop();
    if (Date.now() - since >= SETTLED_MS) moves = 0;
    set({
      status: "reconnecting",
      moving: true,
      waiting: null,
      people: [],
      mic: null,
      notice: null,
      screenOn: false,
      routes: [],
      route: null,
      micHeld: false,
      // No browser shares a screen again without being asked.
      ...(wasSharing && {
        error: "The call moved to a new room. Share your screen again.",
      }),
    });
    let end: CallEnd = "ended";
    while (moves < MOVES.length) {
      await sleep(MOVES[moves++], left);
      if (left.aborted) return;
      try {
        return await connect();
      } catch (error) {
        if (left.aborted) return;
        await drop()
          ?.disconnect()
          .catch(() => undefined);
        if (left.aborted) return;
        const isOver = options.isOver?.(error) ?? false;
        end = isOver ? "ended" : "lost";
        if (isOver || hasPass) break;
      }
    }
    set({ ...IDLE, roomId: options.roomId, title: options.title, end });
  }
  try {
    await connect();
  } catch (error) {
    if (!left.aborted) {
      await drop()
        ?.disconnect()
        .catch(() => undefined);
      if (!left.aborted) set(IDLE);
    }
    throw error;
  }
}

/** One try. A room that didn't open is gone without a trace. */
async function openRoom(
  livekit: typeof LiveKit,
  pass: Pass,
  open: number,
  options: JoinOptions,
  left: AbortSignal,
  watches: Record<Medium, Watch>,
  reconnect: () => void,
  move: (wasSharing: boolean) => void,
): Promise<void> {
  const { DisconnectReason, Room: LiveKitRoom, RoomEvent, Track } = livekit;
  const devices = await speakers.list().catch(() => []);
  if (left.aborted) throw new CallCancelled();
  const chosen = voiceOptions.get();
  const joined = new LiveKitRoom({
    adaptiveStream: true,
    dynacast: true,
    audioCaptureDefaults: audioCapture(
      chosen,
      voiceOptions.phone,
      available(devices, "audioinput", chosen.microphone),
    ),
    publishDefaults: { stopMicTrackOnMute: true },
  });
  const tracks = roomMedia(
    joined,
    livekit.VideoQuality,
    getCall,
    set,
    refresh,
    watches,
    reconnect,
    devices,
  );
  media = tracks;
  let opened = false;
  /** LiveKit takes the screen away a moment before it says why. */
  let wasSharing = false;
  /** When each sender sent their last reactions. */
  const lately = new Map<string, number[]>();
  room = joined;
  /** A room that failed or was left has nothing more to say. */
  const isCall = () => room === joined && opened;
  for (const event of [
    RoomEvent.ParticipantConnected,
    RoomEvent.ParticipantDisconnected,
    RoomEvent.ParticipantNameChanged,
    RoomEvent.TrackMuted,
    RoomEvent.TrackUnmuted,
    RoomEvent.LocalTrackPublished,
    RoomEvent.ActiveSpeakersChanged,
    RoomEvent.ConnectionQualityChanged,
    RoomEvent.AudioPlaybackStatusChanged,
  ] as const) {
    joined.on(event, () => {
      if (room === joined) refresh();
    });
  }
  joined
    .on(RoomEvent.LocalTrackUnpublished, (pub) => {
      if (room !== joined) return;
      if (String(pub.source) === "screen_share") {
        wasSharing = true;
        queueMicrotask(() => {
          wasSharing = false;
        });
      }
      refresh();
    })
    .on(RoomEvent.TrackPublished, (pub) => {
      if (room === joined) tracks.receive(pub);
    })
    .on(RoomEvent.TrackSubscribed, (track, pub) => {
      if (room !== joined) return;
      tracks.receive(pub);
      if (track.kind === Track.Kind.Audio) tracks.playTrack(track);
      refresh();
    })
    .on(RoomEvent.TrackUnsubscribed, (track) => {
      if (room !== joined) return;
      if (track.kind === Track.Kind.Audio) tracks.removeTrack(track);
      refresh();
    })
    .on(RoomEvent.TrackUnpublished, () => {
      if (isCall()) refresh();
    })
    .on(RoomEvent.Reconnecting, () => {
      if (isCall()) set({ status: "reconnecting" });
    })
    .on(RoomEvent.Reconnected, () => {
      if (!isCall()) return;
      set({ status: "connected" });
      void tracks.resume();
      refresh();
    })
    .on(RoomEvent.DataReceived, (payload, participant, _kind, topic) => {
      if (!isCall()) return;
      // From the server alone. Others in the call can send it too.
      if (topic === NEWS_TOPIC && !participant) options.onNews?.();
      if (topic !== REACTION_TOPIC) return;
      const sender = participant?.identity ?? "";
      const now = Date.now();
      const times = (lately.get(sender) ?? []).filter((at) => now - at < 1000);
      if (times.length >= MOST_REACTIONS) return;
      lately.set(sender, [...times, now]);
      const emoji = new TextDecoder().decode(payload);
      // Others send this, so only the known reactions are shown.
      if (REACTIONS.some((item) => item === emoji)) {
        addReaction(emoji, participant?.name || "Guest");
      }
    })
    .on(RoomEvent.Disconnected, (reason) => {
      // A try that fails isn't a call that ended.
      if (!isCall()) return;
      if (
        reason === DisconnectReason.ROOM_DELETED ||
        reason === DisconnectReason.ROOM_CLOSED
      )
        return move(wasSharing);
      drop();
      const end: CallEnd =
        reason === DisconnectReason.PARTICIPANT_REMOVED
          ? "removed"
          : reason === DisconnectReason.DUPLICATE_IDENTITY
            ? "elsewhere"
            : "lost";
      set({ ...IDLE, roomId: options.roomId, title: options.title, end });
    });
  try {
    await joined.connect(pass.url, pass.token, {
      ...(chosen.receive === "sound" && { autoSubscribe: false }),
      peerConnectionTimeout: open,
    });
    if (left.aborted) throw new CallCancelled();
    opened = true;
  } catch (error) {
    if (room === joined) {
      drop();
    }
    await joined.disconnect().catch(() => undefined);
    throw error;
  }
}

export async function leaveCall(): Promise<void> {
  const current = drop();
  window.removeEventListener("pagehide", onPageHide);
  leaving.abort();
  leaving = new AbortController();

  set(IDLE);
  await current?.disconnect();
}

export async function setMicrophone(on: boolean) {
  if (media) await media.setMicrophone(on);
  else if (state.status === "reconnecting") set({ micOn: on });
}
export async function setCamera(on: boolean) {
  if (state.status === "reconnecting" && (on || !media)) set({ cameraOn: on });
  else await media?.setCamera(on);
}
export const setScreenShare = (on: boolean) => media?.setScreen(on);
export async function startSound(): Promise<void> {
  await room?.startAudio();
  refresh();
}

export const dismissCallError = () => set({ error: null });

export async function sendReaction(
  emoji: (typeof REACTIONS)[number],
): Promise<void> {
  if (!room) return;
  addReaction(emoji, "You");
  await room.localParticipant.publishData(new TextEncoder().encode(emoji), {
    reliable: true,
    topic: REACTION_TOPIC,
  });
}

export type { VideoTrack };
