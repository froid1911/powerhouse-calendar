import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  callMedia,
  connectCall,
  dismissCallError,
  getCall,
  leaveCall,
  nameCallIds,
  setCamera,
  setMicrophone,
} from "./livekit.js";
import { voiceOptions } from "./call/voice-options.js";
import { speakers } from "./call/room-media.js";
import * as backgrounds from "./call/background.js";

class Track {
  isMuted = false;
  mediaStreamTrack = { readyState: "live", muted: false };
  attachedElements = [];
  stop = vi.fn();
  restartTrack = vi.fn(async (_options: object) => {
    this.mediaStreamTrack.readyState = "live";
  });
  getSourceTrackSettings = () => ({});
  getProcessor = () => undefined;
  stopProcessor = vi.fn(async () => {});
  applyConstraints = vi.fn();
  getRTCStatsReport = vi.fn(async () => new Map<string, object>());
  constructor(readonly video = false) {}
}
class FakeRoom {
  static all: FakeRoom[] = [];
  publications = new Map<string, { audioTrack?: Track; videoTrack?: Track }>();
  remoteParticipants = new Map();
  canPlaybackAudio = true;
  handlers = new Map<string, (...args: unknown[]) => void>();
  on(event: string, handler: (...args: unknown[]) => void) {
    this.handlers.set(event, handler);
    return this;
  }
  connect = vi.fn(async () => {});
  disconnect = vi.fn(async () => {});
  switchActiveDevice = vi.fn(async () => true);
  constructor(readonly options: object) {
    FakeRoom.all.push(this);
  }
  localParticipant = {
    identity: "me",
    videoTrackPublications: this.publications,
    isMicrophoneEnabled: false,
    isScreenShareEnabled: false,
    getTrackPublication: (source: string) => this.publications.get(source),
    createTracks: vi.fn(async (options: { video?: object; audio?: object }) => [
      new Track(!!options.video),
    ]),
    publishTrack: vi.fn(async (track: Track, _options?: object) => {
      if (track.video) this.publications.set("camera", { videoTrack: track });
      else {
        this.publications.set("microphone", { audioTrack: track });
        this.localParticipant.isMicrophoneEnabled = true;
      }
    }),
    unpublishTrack: vi.fn(async (track: Track) => {
      this.publications.delete(track.video ? "camera" : "microphone");
      if (!track.video) this.localParticipant.isMicrophoneEnabled = false;
    }),
    setMicrophoneEnabled: vi.fn(async (on: boolean) => {
      const mic = this.publications.get("microphone")?.audioTrack;
      if (!mic) throw new Error("announced without a microphone");
      mic.isMuted = !on;
      this.localParticipant.isMicrophoneEnabled = on;
    }),
  };
}
vi.mock("livekit-client", () => ({
  Room: FakeRoom,
  RoomEvent: new Proxy({}, { get: (_, key) => key }),
  Track: { Kind: { Audio: "audio" } },
  DisconnectReason: {
    ...{ DUPLICATE_IDENTITY: 2, PARTICIPANT_REMOVED: 4, ROOM_DELETED: 5 },
    ROOM_CLOSED: 10,
  },
  VideoQuality: { HIGH: 2, LOW: 0 },
}));
const denied = Object.assign(new Error(), { name: "NotAllowedError" });
const pass = vi.fn(async (): Promise<{ url: string; token: string }> => ({
  url: "fake",
  token: String(pass.mock.calls.length),
}));
const join = async (micOn = false, cameraOn = false) => {
  await connectCall({
    pass,
    roomId: "a",
    title: "Meeting",
    onPageClose: () => {},
    micOn,
    cameraOn,
  });
  return FakeRoom.all.at(-1)!;
};
const advance = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const defaults = voiceOptions.get();
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal(
    "document",
    Object.assign(new EventTarget(), { hidden: false }),
  );
  FakeRoom.all = [];
  pass.mockClear();
  voiceOptions.set({ ...defaults, denoise: false });
});
afterEach(async () => {
  await leaveCall();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it("captures before publishing, waits for permission after refusal and reuses a publication", async () => {
  const local = (await join()).localParticipant;
  local.createTracks.mockRejectedValueOnce(denied);
  await setMicrophone(true);
  expect(getCall().micOn).toBe(false);
  expect(getCall().micProblem).toContain("blocks your");
  await advance(16000);
  expect(local.createTracks).toHaveBeenCalledTimes(1);
  callMedia()?.retry("microphone");
  await advance();
  expect(local.publishTrack).toHaveBeenCalledOnce();
  expect(local.setMicrophoneEnabled).not.toHaveBeenCalled();
  expect(getCall().micOn).toBe(true);
  await setMicrophone(false);
  await setMicrophone(true);
  expect(local.setMicrophoneEnabled.mock.calls).toEqual([[false], [true]]);
});
it.each(["mute", "leave"])(
  "stops a late microphone after %s",
  async (action) => {
    const local = (await join()).localParticipant;
    const track = new Track();
    let resolve!: (tracks: Track[]) => void;
    local.createTracks.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const starting = setMicrophone(true);
    await advance();
    const stopping = action === "mute" ? setMicrophone(false) : leaveCall();
    resolve([track]);
    await Promise.all([stopping, starting]);
    expect(track.stop).toHaveBeenCalled();
    expect(local.publishTrack).not.toHaveBeenCalled();
    expect(getCall().micOn).toBe(false);
  },
);
it("never publishes a plain picture when a background fails", async () => {
  vi.spyOn(backgrounds, "backgroundsWork").mockReturnValue(false);
  voiceOptions.set({ background: "blur-light" });
  const local = (await join(false, true)).localParticipant;
  expect(local.publishTrack).not.toHaveBeenCalled();
  expect(getCall().cameraWarning).toContain("background couldn");
  expect(getCall().cameraOn).toBe(false);
  voiceOptions.set({ background: "none" });
  await setCamera(true);
  expect(local.publishTrack).toHaveBeenCalledOnce();
});
it("applies device, constraints and quality changes during the call", async () => {
  vi.spyOn(speakers, "list").mockResolvedValue([
    { kind: "audioinput", label: "USB", deviceId: "usb" },
  ]);
  const room = await join(true, true);
  const camera = room.publications.get("camera")!.videoTrack!;
  voiceOptions.set({
    camera: "webcam",
    microphone: "usb",
    echo: false,
    quality: "240",
  });
  await advance();
  expect(room.switchActiveDevice).toHaveBeenCalledWith(
    "audioinput",
    "usb",
    true,
  );
  expect(
    room.publications.get("microphone")!.audioTrack!.applyConstraints,
  ).toHaveBeenCalledWith(expect.objectContaining({ echoCancellation: false }));
  expect(camera.restartTrack).toHaveBeenCalledWith(
    expect.objectContaining({
      deviceId: "webcam",
      resolution: expect.objectContaining({ height: 240 }),
    }),
  );
  expect(room.localParticipant.publishTrack).toHaveBeenLastCalledWith(
    camera,
    expect.objectContaining({ simulcast: false }),
  );
});
it("restarts ended capture, stops on refusal even across a page return, and allows manual retry", async () => {
  const room = await join(true);
  const mic = room.publications.get("microphone")!.audioTrack!;
  mic.mediaStreamTrack.readyState = "ended";
  await advance(2000);
  expect(mic.restartTrack).toHaveBeenCalledOnce();
  mic.mediaStreamTrack.readyState = "ended";
  mic.restartTrack.mockRejectedValueOnce(denied);
  await advance(10000);
  for (const hidden of [true, false]) {
    Object.assign(document, { hidden });
    document.dispatchEvent(new Event("visibilitychange"));
    await advance(6000);
  }
  expect(mic.restartTrack).toHaveBeenCalledTimes(2);
  expect(getCall().micProblem).toContain("blocks your");
  expect(room.publications.has("microphone")).toBe(false);
  callMedia()?.retry("microphone");
  await advance();
  expect(getCall().micOn).toBe(true);
});
it("publishes stalled sound again, gets a fresh pass, then warns instead of looping", async () => {
  const room = await join(true);
  const stuck = async () =>
    new Map([["out", { type: "outbound-rtp", bytesSent: 42 }]]);
  room.publications
    .get("microphone")!
    .audioTrack!.getRTCStatsReport.mockImplementation(stuck);
  await advance(8000);
  expect(room.localParticipant.publishTrack).toHaveBeenCalledTimes(2);
  await advance(8000);
  expect(room.disconnect).toHaveBeenCalledOnce();
  expect(pass).toHaveBeenCalledTimes(2);
  const next = FakeRoom.all[1];
  expect(next.connect).toHaveBeenCalledWith("fake", "2", expect.anything());
  const track = next.publications.get("microphone")!.audioTrack!;
  track.getRTCStatsReport.mockImplementation(stuck);
  await advance(16000);
  expect(getCall().micWarning).toContain("Nobody can hear");
  expect(pass).toHaveBeenCalledTimes(2);
  callMedia()?.retry("microphone");
  await advance();
  expect(track.restartTrack).toHaveBeenCalledOnce();
});

it("releases a camera that starts after leaving, even in a new call", async () => {
  const local = (await join()).localParticipant;
  const camera = new Track(true);
  let release!: (tracks: Track[]) => void;
  local.createTracks.mockImplementationOnce(
    () =>
      new Promise((done) => {
        release = done;
      }),
  );
  const starting = setCamera(true);
  await advance();
  await leaveCall();
  await join(true);
  release([camera]);
  await starting;
  expect(camera.stop).toHaveBeenCalled();
  expect(local.publishTrack).not.toHaveBeenCalled();
  expect(getCall()).toMatchObject({ micOn: true, cameraOn: false });
});

it("applies the speaker and volume to present and future participants", async () => {
  vi.spyOn(speakers, "list").mockResolvedValue([
    { kind: "audiooutput", label: "Headphones", deviceId: "phones" },
  ]);
  Object.assign(document, { body: { append: vi.fn() } });
  const room = await join();
  const listen = () => {
    const element = {
      style: {},
      volume: 1,
      setSinkId: vi.fn(async () => {}),
      remove: vi.fn(),
    };
    room.handlers.get("TrackSubscribed")!(
      { kind: "audio", attach: () => element },
      { kind: "audio", isDesired: true },
    );
    return element;
  };
  const first = listen();
  voiceOptions.set({ volume: 0.4, speaker: "phones" });
  const second = listen();
  for (const el of [first, second]) {
    expect(el.volume).toBe(0.4);
    expect(el.setSinkId).toHaveBeenCalledWith("phones");
  }
  await leaveCall();
  expect(first.remove).toHaveBeenCalled();
  expect(second.remove).toHaveBeenCalled();
});

it("silences the microphone and the shared tab during a private test", async () => {
  const room = await join(true);
  const tab = Object.assign(new Track(), {
    mediaStreamTrack: { enabled: true },
  });
  room.publications.set("screen_share_audio", { audioTrack: tab });
  await callMedia()!.testMic(true);
  await advance(16000);
  expect(room.localParticipant.isMicrophoneEnabled).toBe(false);
  expect(tab.mediaStreamTrack.enabled).toBe(false);
  await callMedia()!.testMic(false);
  expect(room.localParticipant.isMicrophoneEnabled).toBe(true);
  expect(tab.mediaStreamTrack.enabled).toBe(true);
});

it("reports an interruption on return without restarting a camera held by another app", async () => {
  const phone = voiceOptions.phone;
  voiceOptions.phone = true;
  try {
    const room = await join(false, true);
    const track = room.publications.get("camera")!.videoTrack!;
    track.mediaStreamTrack.muted = true;
    Object.assign(document, { hidden: true });
    document.dispatchEvent(new Event("visibilitychange"));
    await advance(6000);
    track.mediaStreamTrack.muted = false;
    Object.assign(document, { hidden: false });
    document.dispatchEvent(new Event("visibilitychange"));
    await advance();
    expect(getCall().notice).toContain("camera");
    expect(track.restartTrack).not.toHaveBeenCalled();
    await advance(9000);
    expect(getCall().notice).toBeNull();
  } finally {
    voiceOptions.phone = phone;
  }
});

it("keeps both devices off after a long sleep", async () => {
  const room = await join(true, true);
  vi.setSystemTime(Date.now() + 91000);
  document.dispatchEvent(new Event("visibilitychange"));
  await advance(4000);
  expect(getCall()).toMatchObject({ micOn: false, cameraOn: false });
  expect(getCall().notice).toContain("away");
  expect(room.localParticipant.isMicrophoneEnabled).toBe(false);
  expect(room.publications.has("camera")).toBe(false);
});

it("shows people by their own ids, also when the meeting names them late", async () => {
  const room = await join();
  const other = (identity: string) => ({
    identity,
    videoTrackPublications: new Map(),
  });
  room.localParticipant.identity = "m_mine";
  room.remoteParticipants.set("m_mel", other("m_mel"));
  // Somebody who came in with 1.0.9 goes by their own id already.
  room.remoteParticipants.set("0xada", other("0xada"));
  const ids = () => getCall().people.map(({ id }) => id);
  room.handlers.get("ParticipantConnected")?.();
  expect(ids()).toEqual(["m_mine", "m_mel", "0xada"]);
  nameCallIds([
    { callId: "m_mine", id: "0xme" },
    { callId: "m_mel", id: "0xmel" },
  ]);
  expect(ids()).toEqual(["0xme", "0xmel", "0xada"]);
  // Whoever hangs up is off the meeting's list a moment before LiveKit's.
  nameCallIds([]);
  room.handlers.get("ParticipantConnected")?.();
  expect(ids()).toEqual(["0xme", "0xmel", "0xada"]);
});

describe("a room that closes while the call goes on", () => {
  const refused = new Error("Join the meeting first.");
  const start = async (micOn = false, cameraOn = false) => {
    await connectCall({
      ...{ pass, micOn, cameraOn, roomId: "a", title: "Meeting" },
      onPageClose: () => {},
      isOver: (error) => error === refused,
    });
    return FakeRoom.all.at(-1)!;
  };
  const close = (room: FakeRoom, reason = 5) =>
    room.handlers.get("Disconnected")!(reason);

  it.each([5, 10])(
    "is a move, with microphone and camera as they were (%i)",
    async (reason) => {
      const room = await start(true, true);
      close(room, reason);
      expect(getCall()).toMatchObject({
        ...{ status: "reconnecting", moving: true, end: null },
        ...{ micOn: true, cameraOn: true, people: [] },
      });
      await advance(500);
      const next = FakeRoom.all[1];
      expect(next.connect).toHaveBeenCalledWith("fake", "2", expect.anything());
      expect(getCall()).toMatchObject({
        ...{ status: "connected", moving: false, end: null, error: null },
        ...{ micOn: true, cameraOn: true },
      });
      expect([...next.publications.keys()].sort()).toEqual([
        ...["camera", "microphone"],
      ]);
      expect(next.localParticipant.setMicrophoneEnabled).not.toHaveBeenCalled();
    },
  );

  it("leaves off what was off, or was switched off meanwhile", async () => {
    const room = await start(true, false);
    close(room);
    await setMicrophone(false);
    await advance(500);
    expect(getCall()).toMatchObject({ status: "connected", micOn: false });
    expect(FakeRoom.all[1].localParticipant.createTracks).not.toBeCalled();
  });

  it("asks for a screen again that was shared until then", async () => {
    const unshare = (room: FakeRoom) =>
      room.handlers.get("LocalTrackUnpublished")!({ source: "screen_share" });
    const room = await start();
    unshare(room);
    close(room);
    await advance(500);
    expect(getCall()).toMatchObject({ status: "connected", screenOn: false });
    expect(getCall().error).toContain("Share your screen again");
    dismissCallError();
    // One that they stopped themselves is nobody's loss.
    unshare(FakeRoom.all[1]);
    await advance(1000);
    close(FakeRoom.all[1]);
    await advance(1500);
    expect(getCall()).toMatchObject({ status: "connected", error: null });
  });

  it("is the end when the server gives no pass any more", async () => {
    const room = await start(true);
    pass.mockRejectedValueOnce(refused);
    close(room);
    await advance(500);
    expect(getCall()).toMatchObject({
      ...{ status: "idle", end: "ended", roomId: "a", moving: false },
    });
    await advance(60_000);
    expect(pass).toHaveBeenCalledTimes(2);
  });

  it("asks again with growing pauses while the server is silent", async () => {
    const room = await start();
    pass.mockRejectedValueOnce(new Error("silence"));
    pass.mockRejectedValueOnce(new Error("silence"));
    close(room);
    await advance(500 + 1500);
    expect(getCall().status).toBe("reconnecting");
    await advance(4000);
    expect(getCall()).toMatchObject({ status: "connected", end: null });
  });

  it("says that the connection was lost when it stays silent", async () => {
    const room = await start();
    for (let at = 0; at < 4; at += 1)
      pass.mockRejectedValueOnce(new Error("silence"));
    close(room);
    await advance(60_000);
    expect(getCall()).toMatchObject({ status: "idle", end: "lost" });
    expect(pass).toHaveBeenCalledTimes(5);
  });

  it("is no loop, and a call that settled moves again", async () => {
    let room = await start();
    for (const pause of [500, 1500, 4000, 8000]) {
      close(room);
      await advance(pause);
      expect(getCall().status).toBe("connected");
      room = FakeRoom.all.at(-1)!;
    }
    await advance(61_000);
    for (const pause of [500, 1500, 4000, 8000]) {
      close(room);
      await advance(pause);
      room = FakeRoom.all.at(-1)!;
    }
    close(room);
    expect(getCall()).toMatchObject({ status: "idle", end: "ended" });
    await advance(60_000);
    expect(FakeRoom.all).toHaveLength(9);
  });

  it("follows nobody who left meanwhile", async () => {
    const room = await start(true);
    close(room);
    await leaveCall();
    await advance(60_000);
    expect(getCall()).toMatchObject({ status: "idle", end: null });
    expect(pass).toHaveBeenCalledTimes(1);
  });

  it.each([
    [4, "removed"],
    [2, "elsewhere"],
    [undefined, "lost"],
  ])("is not what happened with reason %s: %s", async (reason, end) => {
    const room = await start();
    room.handlers.get("Disconnected")!(reason);
    await advance(60_000);
    expect(getCall()).toMatchObject({ status: "idle", end });
    expect(pass).toHaveBeenCalledTimes(1);
  });
});

it("shows at most 5 reactions a second from one sender", async () => {
  const room = await join();
  const react = (identity: string) =>
    room.handlers.get("DataReceived")!(
      new TextEncoder().encode("🎉"),
      { identity, name: identity },
      undefined,
      "calendar-reaction",
    );
  const shown = () => getCall().reactions.map(({ name }) => name);
  for (let at = 0; at < 50; at += 1) react("g_1");
  react("m_2");
  expect(shown()).toEqual([...Array<string>(5).fill("g_1"), "m_2"]);
  await advance(1000);
  react("g_1");
  expect(shown()).toHaveLength(7);
});
