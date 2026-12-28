/**
 * The call this page is in. It lives outside React, so it goes on while the
 * reader looks something up in the calendar.
 */
import type * as LiveKit from "livekit-client";
import type { Participant, Room, VideoTrack } from "livekit-client";
import { CallCancelled, keepTrying } from "./connect.js";

export type Person = {
  id: string;
  name: string;
  isLocal: boolean;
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
  roomId: string | null;
  title: string;
  people: Person[];
  micOn: boolean;
  cameraOn: boolean;
  screenOn: boolean;
  /** The browser holds back sound until the reader clicks. */
  soundBlocked: boolean;
  reactions: Reaction[];
  end: CallEnd | null;
  error: string | null;
};

export const REACTIONS = ["👍", "❤️", "👏", "😂", "😮", "🎉"] as const;
const REACTION_TOPIC = "calendar-reaction";
const REACTION_MS = 4000;

const IDLE: CallState = {
  status: "idle",
  waiting: null,
  roomId: null,
  title: "",
  people: [],
  micOn: false,
  cameraOn: false,
  screenOn: false,
  soundBlocked: false,
  reactions: [],
  end: null,
  error: null,
};

let state: CallState = IDLE;
let room: Room | null = null;
/** Aborted when the call is left, also while it still connects. */
let leaving = new AbortController();
const listeners = new Set<() => void>();
const sounds = new Map<string, HTMLMediaElement[]>();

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

/** Says what to do about a camera or microphone that doesn't start. */
export function deviceError(
  error: unknown,
  device: "camera" | "microphone" | "screen",
): string {
  const name = error instanceof Error ? error.name : "";
  if (device === "screen") return "Your screen couldn't be shared.";
  if (name === "NotAllowedError") {
    return `Your browser blocks the ${device}. Allow it in the address bar, then turn it on again.`;
  }
  if (name === "NotFoundError") return `No ${device} is connected.`;
  if (name === "NotReadableError")
    return `Another app is using your ${device}.`;
  return `Your ${device} couldn't be started.`;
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
  return {
    id: participant.identity,
    name: participant.name || "Guest",
    isLocal,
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
    micOn: local.isMicrophoneEnabled,
    cameraOn: local.isCameraEnabled,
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

function silence(): void {
  for (const elements of sounds.values())
    for (const element of elements) element.remove();
  sounds.clear();
}

export type Pass = { url: string; token: string };
export type JoinOptions = {
  /** Each try gets a pass of its own. */
  pass: () => Promise<Pass>;
  roomId: string;
  title: string;
  micOn: boolean;
  cameraOn: boolean;
  micId?: string;
  cameraId?: string;
  /** Runs when the page closes during the call. */
  onPageClose: () => void;
};

let pageClosed: (() => void) | null = null;
function onPageHide(event: PageTransitionEvent): void {
  if (state.status !== "idle" && !event.persisted) pageClosed?.();
}

export async function connectCall(options: JoinOptions): Promise<void> {
  await leaveCall();
  const left = leaving.signal;
  set({
    ...IDLE,
    status: "connecting",
    roomId: options.roomId,
    title: options.title,
  });
  pageClosed = options.onPageClose;
  window.addEventListener("pagehide", onPageHide);
  try {
    const livekit = await loadLiveKit();
    await keepTrying(
      options.pass,
      (pass, open) => openRoom(livekit, pass, open, options, left),
      { left, waiting: (waiting) => set({ waiting }) },
    );
  } catch (error) {
    if (!left.aborted) set(IDLE);
    throw error;
  }
  set({ status: "connected", waiting: null });
  refresh();
  if (options.micOn) await setMicrophone(true);
  // Another call may have begun while the microphone started.
  if (options.cameraOn && !left.aborted) await setCamera(true);
}

/** One try. A room that didn't open is gone without a trace. */
async function openRoom(
  livekit: typeof LiveKit,
  pass: Pass,
  open: number,
  options: JoinOptions,
  left: AbortSignal,
): Promise<void> {
  const { DisconnectReason, Room: LiveKitRoom, RoomEvent, Track } = livekit;
  const joined = new LiveKitRoom({
    adaptiveStream: true,
    dynacast: true,
    audioCaptureDefaults: options.micId
      ? { deviceId: options.micId }
      : undefined,
    videoCaptureDefaults: options.cameraId
      ? { deviceId: options.cameraId }
      : undefined,
  });
  let opened = false;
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
    RoomEvent.LocalTrackUnpublished,
    RoomEvent.ActiveSpeakersChanged,
    RoomEvent.ConnectionQualityChanged,
    RoomEvent.AudioPlaybackStatusChanged,
  ] as const) {
    joined.on(event, refresh);
  }
  joined
    .on(RoomEvent.TrackSubscribed, (track, publication) => {
      if (room !== joined) return;
      if (track.kind === Track.Kind.Audio) {
        const element = track.attach();
        element.hidden = true;
        document.body.append(element);
        sounds.set(publication.trackSid, [element]);
      }
      refresh();
    })
    .on(RoomEvent.TrackUnsubscribed, (track, publication) => {
      if (track.kind === Track.Kind.Audio) {
        for (const element of track.detach()) element.remove();
        sounds.delete(publication.trackSid);
      }
      refresh();
    })
    .on(RoomEvent.Reconnecting, () => {
      if (isCall()) set({ status: "reconnecting" });
    })
    .on(RoomEvent.Reconnected, () => {
      if (!isCall()) return;
      set({ status: "connected" });
      refresh();
    })
    .on(RoomEvent.DataReceived, (payload, participant, _kind, topic) => {
      if (topic !== REACTION_TOPIC || !isCall()) return;
      const emoji = new TextDecoder().decode(payload);
      // Others send this, so only the known reactions are shown.
      if (REACTIONS.some((item) => item === emoji)) {
        addReaction(emoji, participant?.name || "Guest");
      }
    })
    .on(RoomEvent.Disconnected, (reason) => {
      // A try that fails isn't a call that ended.
      if (!isCall()) return;
      room = null;
      silence();
      const end: CallEnd =
        reason === DisconnectReason.PARTICIPANT_REMOVED
          ? "removed"
          : reason === DisconnectReason.ROOM_DELETED ||
              reason === DisconnectReason.ROOM_CLOSED
            ? "ended"
            : reason === DisconnectReason.DUPLICATE_IDENTITY
              ? "elsewhere"
              : "lost";
      set({ ...IDLE, roomId: options.roomId, title: options.title, end });
    });
  try {
    await joined.connect(pass.url, pass.token, {
      peerConnectionTimeout: open,
    });
    if (left.aborted) throw new CallCancelled();
    opened = true;
  } catch (error) {
    if (room === joined) {
      room = null;
      silence();
    }
    await joined.disconnect().catch(() => undefined);
    throw error;
  }
}

export async function leaveCall(): Promise<void> {
  const current = room;
  leaving.abort();
  leaving = new AbortController();
  room = null;
  silence();
  set(IDLE);
  await current?.disconnect();
}

async function toggle(
  device: "camera" | "microphone" | "screen",
  action: (current: Room) => Promise<unknown>,
): Promise<void> {
  const current = room;
  if (!current) return;
  try {
    await action(current);
    if (room !== current) return;
    set({ error: null });
  } catch (error) {
    if (room !== current) return;
    // Closing the browser's screen picker is a choice, not an error.
    const dismissed =
      device === "screen" && (error as Error)?.name === "NotAllowedError";
    set({ error: dismissed ? null : deviceError(error, device) });
  }
  refresh();
}

export const setMicrophone = (on: boolean) =>
  toggle("microphone", (current) =>
    current.localParticipant.setMicrophoneEnabled(on),
  );
export const setCamera = (on: boolean) =>
  toggle("camera", (current) => current.localParticipant.setCameraEnabled(on));
export const setScreenShare = (on: boolean) =>
  toggle("screen", (current) =>
    current.localParticipant.setScreenShareEnabled(on, { audio: true }),
  );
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
