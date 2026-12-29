/** What is asked of LiveKit for the pictures of the others, with its own code. */
import {
  RemoteTrackPublication,
  RemoteVideoTrack,
  type Room,
  VideoQuality,
} from "livekit-client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CallState } from "../livekit.js";
import { roomMedia } from "./room-media.js";

class Stream {
  tracks: Array<{ kind: string }> = [];
  getTracks = () => this.tracks;
  getVideoTracks = () => this.tracks;
  getAudioTracks = () => [];
  addTrack = (track: { kind: string }) => void this.tracks.push(track);
  removeTrack = () => void (this.tracks = []);
}
class Observer {
  observe = () => undefined;
  unobserve = () => undefined;
}
/** A video that is on the page, or not. */
const video = (height: number) =>
  Object.assign(new EventTarget(), {
    ...{ clientWidth: height * 2, clientHeight: height },
    ...{ offsetWidth: height * 2, offsetHeight: height },
    ...{ offsetTop: 0, offsetLeft: 0, offsetParent: null, hidden: false },
    ...{ style: {}, srcObject: null, play: async () => undefined },
    getBoundingClientRect: () => ({ top: 0, left: 0 }),
  });

let media: ReturnType<typeof roomMedia>;
beforeEach(() => {
  const page = Object.assign(new EventTarget(), {
    createElement: () => video(0),
    visibilityState: "visible",
  });
  vi.stubGlobal("document", page);
  vi.stubGlobal(
    "window",
    Object.assign(new EventTarget(), {
      ...{ document: page, innerWidth: 1000, innerHeight: 800 },
      ...{ pageXOffset: 0, pageYOffset: 0 },
      getComputedStyle: () => ({ display: "block" }),
    }),
  );
  vi.stubGlobal("getComputedStyle", () => ({ display: "block" }));
  vi.stubGlobal("MediaStream", Stream);
  vi.stubGlobal("HTMLVideoElement", EventTarget);
  vi.stubGlobal("HTMLAudioElement", Stream);
  vi.stubGlobal("IntersectionObserver", Observer);
  vi.stubGlobal("ResizeObserver", Observer);
  media = roomMedia(
    {
      localParticipant: { getTrackPublication: () => undefined },
    } as never as Room,
    VideoQuality,
    () => ({}) as CallState,
    () => undefined,
    () => undefined,
    { microphone: {}, camera: {} },
    () => undefined,
    [],
  );
});
afterEach(() => {
  media.close();
  vi.unstubAllGlobals();
});

it("has a picture sent only while it is drawn, also one that never was", () => {
  const info = { sid: "TR_1", name: "", layers: [] };
  const publication = new RemoteTrackPublication(
    "video" as never,
    info as never,
    true,
  );
  /** What the server was told last. */
  let isSent = true;
  publication.on(
    "updateSettings" as never,
    ((settings: { disabled: boolean }) => {
      isSent = !settings.disabled;
    }) as never,
  );
  media.receive(publication);
  const track = new RemoteVideoTrack(
    Object.assign(new EventTarget(), { kind: "video" }) as never,
    "TR_1",
    {} as RTCRtpReceiver,
    {},
  );
  publication.setTrack(track);
  media.receive(publication);
  expect(isSent).toBe(false);

  const element = video(300) as never as HTMLVideoElement;
  track.attach(element);
  expect(isSent).toBe(true);
  // One that is drawn is left alone.
  media.receive(publication);
  expect(track.attachedElements).toEqual([element]);
  expect(isSent).toBe(true);
  track.detach(element);
  expect(isSent).toBe(false);
});
