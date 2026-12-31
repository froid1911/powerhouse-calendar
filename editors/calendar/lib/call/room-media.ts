import {
  createBackground,
  backgroundsWork,
  type BackgroundProcessor,
} from "./background.js";
import {
  available,
  audioCapture,
  playOn,
  resolution,
  type Device,
} from "./call-devices.js";
import { callMeter } from "./call-meter.js";
import { check, outgoing, type Medium, type Watch } from "./call-watch.js";
import { connection, type Sample } from "./call-stats.js";
import type * as LiveKit from "livekit-client";
import { createMicPipeline, type MicPipeline } from "./mic-pipeline.js";
import {
  keptRoute,
  type Relay,
  type Route,
  routeLine,
  routesOf,
  speakersHere,
  usualOf,
} from "./sound-route.js";
import { voiceOptions as options } from "./voice-options.js";
import type { CallState } from "../livekit.js";
export type MicReport = {
  /** The browser's own; undefined where it doesn't say. */
  echoCancellation: boolean | string | undefined;
  noiseSuppression: boolean | undefined;
  autoGainControl: boolean | undefined;
  guard: boolean;
  denoise: boolean;
};
/** What to tell someone whose microphone didn't turn on. */
export function micMessage(error: unknown): string {
  const name = (error as { name?: string } | null)?.name;
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "The browser blocks your microphone: allow it with the icon beside the web address, then unmute.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return "No microphone was found: connect one, then unmute.";
  }
  if (name === "NotReadableError" || name === "AbortError") {
    return "Another app is using your microphone: close that app, then unmute.";
  }
  return "Your microphone couldn't be turned on: try unmuting again.";
}

/** What to tell someone whose camera didn't turn on. */
function cameraMessage(error: unknown): string {
  return micMessage(error)
    .replaceAll("microphone", "camera")
    .replace("then unmute", "then turn it on again")
    .replace("try unmuting again", "try again");
}
const backgroundProblem =
  "Your camera is off: the background couldn't be shown. Choose None under Background, or turn the camera on again.";
const cameraOptions = () => ({
  resolution: resolution(options.get().quality),
  ...(options.get().camera
    ? { deviceId: options.get().camera }
    : { facingMode: "user" as const }),
});
const RATES = {
  auto: 1_200_000,
  1080: 3_000_000,
  720: 1_200_000,
  480: 600_000,
  240: 180_000,
};
const encoding = () => ({
  maxBitrate: RATES[options.get().quality],
  maxFramerate: 30,
});
/** Smaller copies for those who show it small. Of 240 lines there is one. */
const cameraPublish = () => ({
  videoEncoding: encoding(),
  simulcast: options.get().quality !== "240",
});
const cameraSources = new WeakMap<LiveKit.LocalTrack, MediaStreamTrack>();
const applyBackground = async (
  track: LiveKit.LocalVideoTrack,
  broken: () => void,
) => {
  const choice = options.get().background;
  const had = track.getProcessor() as BackgroundProcessor | undefined;
  if (choice === "none") {
    if (had) await track.stopProcessor();
    cameraSources.delete(track);
    return;
  }
  if (!backgroundsWork()) throw new Error(backgroundProblem);
  if (had) {
    await had.use(choice);
    if (!had.works() || !had.processedTrack) throw new Error(backgroundProblem);
    return;
  }
  const effect = createBackground(choice, () => {
    if (track.getProcessor() === effect) broken();
  });
  // LiveKit otherwise substitutes the raw track when restart returns no output.
  const init = effect.init.bind(effect);
  effect.init = async (args) => {
    cameraSources.set(track, args.track);
    await init(args);
    if (
      !effect.works() ||
      !effect.processedTrack ||
      effect.processedTrack === args.track
    ) {
      await effect.destroy();
      throw new Error(backgroundProblem);
    }
  };
  const restart = effect.restart.bind(effect);
  effect.restart = async (args) => {
    try {
      cameraSources.set(track, args.track);
      await restart(args);
      if (
        !effect.works() ||
        !effect.processedTrack ||
        effect.processedTrack === args.track
      )
        throw new Error(backgroundProblem);
    } catch (error) {
      broken();
      throw error;
    }
  };
  await track.setProcessor(effect);
  if (!effect.works() || !effect.processedTrack)
    throw new Error(backgroundProblem);
};

export const preview = (
  show: (track: LiveKit.LocalVideoTrack | null, error?: string) => void,
) => {
  let closed = false;
  let track: LiveKit.LocalVideoTrack | undefined;
  const stop = () => {
    track?.stop();
  };
  const fail = (message: string) => {
    stop();
    if (!closed) show(null, message);
    closed = true;
  };
  void (async () => {
    try {
      const kit = await import("livekit-client");
      if (closed) return;
      track = await kit.createLocalVideoTrack(cameraOptions());
      if (closed) return stop();
      if (options.get().background !== "none")
        await applyBackground(track, () => fail(backgroundProblem));
      if (closed) return stop();
      show(track);
    } catch (error) {
      fail(track ? backgroundProblem : cameraMessage(error));
    }
  })();
  return () => {
    closed = true;
    stop();
  };
};

// The browser may pause one's own picture when the first camera stops.
const playAgain = (track: LiveKit.LocalVideoTrack) => {
  for (const element of track.attachedElements) {
    void element.play().catch(() => undefined);
  }
};
export const speakers = speakersHere(options.phone);
const denied = (error: unknown) =>
  ["NotAllowedError", "SecurityError"].includes(
    (error as Error | undefined)?.name ?? "",
  );

export function roomMedia(
  joined: LiveKit.Room,
  quality: typeof LiveKit.VideoQuality,
  get: () => CallState,
  update: (changes: Partial<CallState>) => void,
  refresh: () => void,
  watches: Record<Medium, Watch>,
  reconnect: () => void,
  initialDevices: readonly Device[],
) {
  let room: LiveKit.Room | null = joined;
  const set = (changes: Partial<CallState>) => {
    if (room) update(changes);
  };
  let devices = initialDevices;
  let testing = false;
  let silencedTab: MediaStreamTrack | undefined;
  let previous: Sample[] = [];
  let micId = "";
  let constraintsChanged = false;
  const players = new Set<HTMLMediaElement>();
  /** The sound of the others, for the echo guard. */
  const others = new Map<LiveKit.RemoteTrack, MediaStreamTrack>();
  /** Where the sound was sent; null leaves it to the phone. */
  let chosen: Route | null = null;
  /** The previous list lets us recognize a device when its id changes. */
  let seen: readonly Route[] = [];
  let relay: Relay | null = null;
  let switching = false;
  /** What the browser said of the last switch that failed. */
  let routeError: string | null = null;
  const micTrack = (): LiveKit.LocalAudioTrack | undefined =>
    room?.localParticipant.getTrackPublication(
      "microphone" as LiveKit.Track.Source,
    )?.audioTrack;
  /** What the microphone goes through, if anything. */
  const pipelineOf = (track: LiveKit.LocalAudioTrack | undefined) =>
    track?.getProcessor() as MicPipeline | undefined;
  /** The others as the loudspeaker plays them. */
  const audible = () => others.values();

  const reportMic = () => {
    const track = micTrack();
    if (!track || track.isMuted) {
      if (get().mic) set({ mic: null });
      return;
    }
    if (enabled("microphone")) meter.follow(track.mediaStreamTrack);
    const from = track.getSourceTrackSettings();
    const { guard, denoise } = options.get();
    const works = pipelineOf(track)?.works() ?? false;
    set({
      mic: {
        echoCancellation: from.echoCancellation,
        noiseSuppression: from.noiseSuppression,
        autoGainControl: from.autoGainControl,
        guard: works && guard,
        denoise: works && denoise,
      },
    });
  };

  let treating = Promise.resolve();
  /**
   * Echo guard and noise suppression, as chosen on this device. After the
   * microphone is on, and never in its way: what fails here leaves it plain.
   */
  const treatMic = (): Promise<void> => {
    treating = treating.then(async () => {
      const track = micTrack();
      if (!track || track.isMuted) return reportMic();
      const { guard, denoise } = options.get();
      const stages = { guard, denoise };
      try {
        const has = pipelineOf(track);
        if (!stages.guard && !stages.denoise) {
          if (has) await track.stopProcessor();
        } else if (has?.works()) {
          await has.setStages(stages);
        } else {
          const next = createMicPipeline(() => {
            void track
              .stopProcessor()
              .catch(() => undefined)
              .then(reportMic);
          });
          next.hear(audible());
          await next.setStages(stages);
          if (track !== micTrack() || track.isMuted) return;
          await track.setProcessor(next);
          if (!next.works()) await track.stopProcessor();
        }
      } catch {
        await track.stopProcessor().catch(() => undefined);
      }
      reportMic();
    });
    return treating;
  };
  const listenToOthers = () => pipelineOf(micTrack())?.hear(audible());
  /** On Android the sound stays at the ear only while the mic is open. */
  const holdsMic = () => speakers.way === "microphone" && chosen !== null;
  const keepMic = () => {
    const track = micTrack();
    if (track) track.stopOnMute = !holdsMic();
  };
  const input = () =>
    (speakers.way === "microphone" ? chosen?.id : undefined) ??
    available(devices, "audioinput", options.get().microphone);
  const capture = () => audioCapture(options.get(), options.phone, input());
  const output = () =>
    options.phone
      ? ""
      : available(devices, "audiooutput", options.get().speaker);
  const adjust = (player: HTMLMediaElement) => {
    void playOn(player, output(), options.get().volume).catch(() => undefined);
  };
  const adjustAll = () => {
    players.forEach(adjust);
    relay?.volume(options.get().volume);
  };

  let applying: Promise<void> | null = null;
  /** Brings the microphone in line with the settings, one step at a time. */
  const bringInLine = async (): Promise<void> => {
    for (;;) {
      const live = room;
      if (!live) return;
      const on = enabled("microphone");
      if (
        get().status !== "connected" &&
        (on || !live.localParticipant.isMicrophoneEnabled)
      )
        return;
      const id = input();
      if (
        constraintsChanged ||
        (speakers.way !== "microphone" && id !== micId)
      ) {
        const update = constraintsChanged;
        constraintsChanged = false;
        try {
          if (speakers.way !== "microphone" && id !== micId) {
            micId = id;
            try {
              await live.switchActiveDevice(
                "audioinput",
                id || "default",
                !!id,
              );
            } catch (error) {
              if (room !== live) return;
              if (!id || denied(error)) throw error;
              await live.switchActiveDevice("audioinput", "default", false);
              if (room !== live) return;
              devices = devices.filter((d) => d.deviceId !== id);
              micId = "";
            }
          }
          if (room !== live) return;
          if (update) {
            const constraints = audioCapture(options.get(), options.phone, "");
            Object.assign(live.options.audioCaptureDefaults!, constraints);
            await micTrack()?.applyConstraints(constraints);
          }
          if (room === live) {
            await treatMic();
            if (room === live && on) set({ micProblem: null });
          }
        } catch (error) {
          if (room === live)
            set({
              micProblem: micMessage(error),
              ...(denied(error) && { micOn: false }),
            });
        }
        continue;
      }
      const publication = live.localParticipant.getTrackPublication(
        "microphone" as LiveKit.Track.Source,
      );
      if (
        publication
          ? live.localParticipant.isMicrophoneEnabled === on
          : !on && !holdsMic()
      )
        return;
      try {
        if (!publication) {
          // Not with `setMicrophoneEnabled`: LiveKit then tells the server of
          // a muted microphone before the browser gives one. If the browser
          // says no at once, the server keeps that, takes the next microphone
          // for it and passes on nothing, though it looks turned on here.
          const [track] = await live.localParticipant.createTracks({
            audio: capture(),
          });
          try {
            if (!on) {
              // Muted before it is sent: nobody hears a moment of it. Off, not
              // only silent: the browser's recording sign goes out.
              (track as LiveKit.LocalAudioTrack).stopOnMute = !holdsMic();
              await track.mute();
            }
            if (room !== live || !(on ? enabled("microphone") : holdsMic())) {
              track.stop();
              continue;
            }
            await live.localParticipant.publishTrack(track);
            if (room !== live || (on && !enabled("microphone"))) {
              track.stop();
              await live.localParticipant.unpublishTrack(track, true);
              continue;
            }
          } catch (error) {
            track.stop();
            throw error;
          }
          if (!on) {
            if (room !== live) return;
            keepMic();
            set({ micProblem: null });
            void seeRoutes();
            continue;
          }
        } else await live.localParticipant.setMicrophoneEnabled(on);
        // The call got a new room meanwhile: do the same there.
        if (room !== live) return;
        keepMic();
        void treatMic();
        if (on) {
          relay?.again();
          // Now that it may be used, the browser says what there is.
          void seeRoutes();
        }
        if (on) set({ micProblem: null, micUsed: true });
        if (live.localParticipant.isMicrophoneEnabled !== on) return;
      } catch (error) {
        if (room !== live || (on && !enabled("microphone"))) return;
        if (!on) micTrack()?.stop();
        if (holdsMic() && !denied(error)) {
          // It may be the place that is gone, not the microphone.
          await playAsUsual(error);
          continue;
        }
        // Off again, so that the button shows what is true.
        set({ micProblem: micMessage(error) });
        chosen = null;
        showRoute();
        set({ micOn: false });

        return;
      }
    }
  };
  let asked = false;
  const applyMic = (): Promise<void> => {
    asked = true;
    applying ??= (async () => {
      await Promise.resolve();
      try {
        while (asked) {
          asked = false;
          await bringInLine();
          if (room) refresh();
        }
      } finally {
        // Right with the last look, so that nobody asks in between unheard.
        applying = null;
      }
    })();
    return applying;
  };
  const play = (track: LiveKit.RemoteTrack) => {
    const player = track.attach();
    adjust(player);
    player.style.display = "none";
    document.body.append(player);
    players.add(player);
  };
  const stopPlaying = (track: LiveKit.RemoteTrack) => {
    for (const player of track.detach()) {
      // A picture's element belongs to the page.
      if (players.delete(player)) player.remove();
    }
  };
  const showRoute = () => {
    const route = chosen ?? usualOf(seen) ?? null;
    set({ route, micHeld: holdsMic() });
  };

  /** Sends the sound where it was asked to go. Throws if that didn't work. */
  const routeSound = async (): Promise<void> => {
    if (speakers.way === "output") {
      if (chosen) {
        relay ??= speakers.relay(() => void playAsUsual("it stopped"));
        // Nothing may wait before this: it is only allowed in a tap.
        await relay.to(chosen);
        relay.volume(options.get().volume);

        for (const track of others.keys()) stopPlaying(track);
        relay.hear(others.values());
      } else if (relay) {
        relay.close();
        relay = null;
        for (const track of others.keys()) {
          if (track.attachedElements.length === 0) play(track);
        }
      }
      return;
    }
    const live = room;
    if (!live) return;
    keepMic();
    const id = input() || "default";
    const there = await live.switchActiveDevice("audioinput", id);
    if (room !== live) return;
    if (chosen && !there) throw new Error("another device was used");
    const track = micTrack();
    // Muted, LiveKit leaves it as it is until it is on again.
    if (track?.isMuted && chosen) await track.restartTrack();
    else if (track?.isMuted) track.stop();
    // Not waited for: it may be what asked for this.
    void applyMic();
    void treatMic();
  };

  /** Whatever went wrong: nobody is left without sound. */
  const playAsUsual = async (why: unknown): Promise<void> => {
    chosen = null;
    const { name, message } = (why ?? {}) as Partial<Error>;
    routeError = typeof why === "string" ? why : `${name}: ${message}`;
    console.warn("[calendar] switching the sound failed:", why);
    set({
      routeProblem: "The sound couldn't be switched. It plays as before.",
    });
    showRoute();
    try {
      await routeSound();
    } catch (error) {
      // The microphone was let go for the switch, and doesn't come back.
      set({ micProblem: micMessage(error) });
      set({ micOn: false });
    }
  };

  const setRoute = async (route: Route): Promise<void> => {
    if (switching || !get().routes.some((r) => r.id === route.id)) return;
    switching = true;
    chosen = route.id === usualOf(seen)?.id ? null : route;
    set({ routeProblem: null });
    try {
      await routeSound();
      routeError = null;
    } catch (error) {
      await playAsUsual(error);
    } finally {
      switching = false;
    }
    showRoute();
  };

  let listing = 0;
  /** Looks at what there is to choose from, and drops a choice that is over. */
  const seeRoutes = async (): Promise<void> => {
    const live = room;
    const request = ++listing;
    const listed = await speakers.list().catch(() => null);
    if (!listed || live !== room || request !== listing) return;
    devices = listed;
    adjustAll();
    if (speakers.way !== "microphone" && input() !== micId) void applyMic();
    if (!speakers.way) return;
    const can = get().status === "connected";
    const routes = can ? routesOf(speakers.way, devices) : [];
    const kept = keptRoute(chosen, seen, routes);
    const over = chosen !== null && kept === null;
    chosen = kept;
    seen = routes;
    set({ routes: routes.length > 1 ? routes : [] });
    showRoute();
    if (over) await routeSound().catch(playAsUsual);
  };
  const ownCamera = (live: LiveKit.Room) =>
    live.localParticipant.getTrackPublication("camera" as LiveKit.Track.Source)
      ?.videoTrack;

  let changing: Promise<void> | undefined;
  const queueCamera = (live: LiveKit.Room, work: () => Promise<void>) => {
    const run = () => (room === live ? work() : Promise.resolve());
    const next = changing ? changing.then(run, run) : run();
    const done = next.finally(() => {
      if (changing === done) changing = undefined;
    });
    changing = done;
    return done;
  };
  const brokenCamera = (live: LiveKit.Room, track: LiveKit.LocalVideoTrack) => {
    if (room !== live || ownCamera(live) !== track) return;
    track.stop();
    set({ cameraOn: false });
    set({ videoProblem: backgroundProblem, cameraWarning: backgroundProblem });
    void setCamera(false, true);
  };
  const setCamera = (on: boolean, restoring = false): Promise<void> => {
    const live = room;
    if (on && (!live || get().status !== "connected")) return Promise.resolve();
    set({ cameraOn: on });
    if (!on && !restoring) reset("camera");
    if (!restoring) set({ videoProblem: null, cameraWarning: null });
    if (!live) return Promise.resolve();
    return queueCamera(live, async () => {
      const person = live.localParticipant;
      let track: LiveKit.LocalVideoTrack | undefined;
      const wanted = () => room === live && get().cameraOn;
      try {
        if (!on) {
          const current = ownCamera(live);
          // Muting alone keeps the old processor and constraints for unmute.
          if (current) {
            current.stop();
            await person.unpublishTrack(current, true);
          }
        } else if (wanted() && !ownCamera(live)) {
          const [created] = await person.createTracks({
            video: cameraOptions(),
          });
          const camera = created as LiveKit.LocalVideoTrack;
          track = camera;
          let failed = false;
          // The choice can change while the browser is asking for permission.
          while (wanted()) {
            const choice = options.get().background;
            if (choice !== "none" || camera.getProcessor()) {
              await applyBackground(camera, () => {
                failed = true;
                brokenCamera(live, camera);
              });
            }
            if (failed) throw new Error(backgroundProblem);
            if (choice === options.get().background) break;
          }
          if (!wanted()) {
            camera.stop();
            return;
          }
          await person.publishTrack(camera, cameraPublish());
          if (!wanted() || failed) {
            camera.stop();
            await person.unpublishTrack(camera, true);
            if (failed) throw new Error(backgroundProblem);
          }
        }
      } catch (error) {
        track?.stop();
        if (room !== live || !get().cameraOn) return;
        set({ cameraOn: false });
        const problem =
          track && options.get().background !== "none"
            ? backgroundProblem
            : cameraMessage(error);
        set({ videoProblem: problem, cameraWarning: problem });
      }
      if (room === live) refresh();
    });
  };

  const updateCamera = (source: boolean, effect: boolean, size: boolean) => {
    const live = room;
    if (!live || !get().cameraOn) return;
    void queueCamera(live, async () => {
      const track = ownCamera(live);
      if (!track || !get().cameraOn) return;
      try {
        if (effect) {
          const pause =
            options.get().background !== "none" && !track.getProcessor();
          if (pause) await track.pauseUpstream();
          if (room !== live || !get().cameraOn) return;
          await applyBackground(track, () => brokenCamera(live, track));
          if (pause && room === live && get().cameraOn)
            await track.resumeUpstream();
        }
        if ((source || size) && room === live) {
          const person = live.localParticipant;
          // The smaller copies are cut for the size it was published with.
          if (size) await person.unpublishTrack(track, false);
          await track.restartTrack(cameraOptions());
          if (room !== live || (size && !get().cameraOn)) {
            track.stop();
            return;
          }
          if (size) {
            const treated = track.getProcessor() as
              | BackgroundProcessor
              | undefined;
            if (options.get().background !== "none" && !treated?.works())
              throw new Error(backgroundProblem);
            await person.publishTrack(track, cameraPublish());
          }
          playAgain(track);
          refresh();
        }
      } catch (error) {
        if (room !== live) {
          track.stop();
          return;
        }
        // Between two publications it isn't the call's camera: ended here.
        if (ownCamera(live) !== track) track.stop();
        if (effect || options.get().background !== "none") {
          if (ownCamera(live) === track) return brokenCamera(live, track);
          set({ cameraOn: false });
          set({
            videoProblem: backgroundProblem,
            cameraWarning: backgroundProblem,
          });
        } else {
          set({
            videoProblem: cameraMessage(error),
            cameraWarning: cameraMessage(error),
          });
        }
        void setCamera(false, true);
      }
    });
  };

  const screenRate = () => (options.get().smooth ? 30 : 15);
  const setScreen = async (on: boolean): Promise<void> => {
    const live = room;
    if (!live || get().status !== "connected") return;
    set({ error: null });
    try {
      await live.localParticipant.setScreenShareEnabled(
        on,
        {
          // A tab's sound comes along. The computer's doesn't: the others would
          // hear themselves.
          audio: true,
          systemAudio: "exclude",
          selfBrowserSurface: "exclude",
          surfaceSwitching: "include",
          contentHint: options.get().smooth ? "motion" : "detail",
          resolution: { width: 1920, height: 1080, frameRate: screenRate() },
        },
        {
          screenShareEncoding: {
            maxBitrate: 2_500_000,
            maxFramerate: screenRate(),
          },
        },
      );
    } catch (error) {
      if (room === live)
        set({
          error: denied(error) ? null : "Your screen couldn't be shared.",
        });
    }
    if (room === live) refresh();
  };

  const receive = (publication: LiveKit.RemoteTrackPublication) => {
    const video = publication.kind === "video";
    const mode = options.get().receive;
    const wanted = !video || mode !== "sound";
    if (publication.isDesired !== wanted) publication.setSubscribed(wanted);
    if (video && wanted) {
      publication.setVideoQuality(
        mode === "small" ? quality.LOW : quality.HIGH,
      );
      // LiveKit counts a picture as seen, and has it sent, until an element
      // let go of it. One on another page of the call never had an element.
      const { track } = publication;
      if (track?.attachedElements.length === 0) track.detach(track.attach());
    }
  };
  const receiveAll = () => {
    for (const person of room?.remoteParticipants.values() ?? []) {
      for (const pub of person.trackPublications.values()) receive(pub);
    }
    refresh();
  };

  const screenQuality = async (live: LiveKit.Room) => {
    const track = live.localParticipant.getTrackPublication(
      "screen_share" as LiveKit.Track.Source,
    )?.videoTrack;
    if (!track) return;
    const rate = screenRate();
    const source = track.mediaStreamTrack;
    source.contentHint = options.get().smooth ? "motion" : "detail";
    await source.applyConstraints({
      ...source.getConstraints(),
      frameRate: rate,
    });
    const sender = track.sender;
    if (!sender || room !== live) return;
    const params = sender.getParameters();
    for (const layer of params.encodings) layer.maxFramerate = rate;
    await sender.setParameters(params);
  };
  let screenChange = Promise.resolve();
  let before = options.get();
  const unsubscribe = options.subscribe(() => {
    const old = before;
    const next = options.get();
    before = next;

    const live = room;
    if (old.volume !== next.volume || old.speaker !== next.speaker) adjustAll();
    if (!live) return;
    if (
      old.echo !== next.echo ||
      old.gain !== next.gain ||
      old.noise !== next.noise
    )
      constraintsChanged = true;
    if (constraintsChanged || old.microphone !== next.microphone)
      void applyMic();
    else if (old.guard !== next.guard || old.denoise !== next.denoise)
      void treatMic();
    if (old.receive !== next.receive) receiveAll();
    if (old.smooth !== next.smooth && get().screenOn)
      screenChange = screenChange
        .then(() => (room === live ? screenQuality(live) : undefined))
        .catch(() => {
          if (room === live)
            set({ error: "The screen speed couldn't be changed." });
        });
    const source = old.camera !== next.camera;
    const size = old.quality !== next.quality;
    const effect = old.background !== next.background;
    if (effect && get().videoProblem === backgroundProblem)
      set({ videoProblem: null, cameraWarning: null });
    if (source || effect || size) updateCamera(source, effect, size);
  });

  // ── outgoing sound and picture ──────────────────────────────────────────

  const meter = callMeter();
  const enabled = (kind: Medium) =>
    kind === "camera" ? get().cameraOn : !testing && get().micOn;
  const warning = (kind: Medium, failed: boolean) => {
    const key = kind === "camera" ? "cameraWarning" : "micWarning";
    const device = options.phone ? "phone" : "computer";
    const text =
      kind === "camera"
        ? `Nobody can see you: your ${device} gives no picture. Check that no other app uses the camera.`
        : `Nobody can hear you: your ${device} gives no sound. Check that no other app uses the microphone.`;
    const value = failed ? text : null;
    if (get()[key] !== value) set({ [key]: value });
  };
  const reset = (kind: Medium) => {
    watches[kind] = {};
    warning(kind, false);
    if (kind === "microphone") meter.follow();
  };
  let retryWatch: ((kind: Medium) => void) | undefined;
  let stopWatching: (() => void) | undefined;
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;
  const notice = (text: string) => {
    clearTimeout(noticeTimer);
    set({ notice: text });
    noticeTimer = setTimeout(() => set({ notice: null }), 8000);
  };
  let lastCheck = Date.now();
  const muteAfterGap = () => {
    const now = Date.now();
    const gap = now - lastCheck;
    lastCheck = now;
    if (gap <= 90000 || (!get().micOn && !get().cameraOn)) return;
    notice("You were away for a while, so your microphone and camera are off.");
    void setMicrophone(false);
    void setCamera(false);
  };
  const watchRoom = (live: LiveKit.Room, reconnect: () => void) => {
    const page = globalThis.document;
    let grace: ReturnType<typeof setTimeout> | undefined;
    const active = (kind: Medium) =>
      room === live && get().status === "connected" && enabled(kind);
    const observe = (kind: Medium) => {
      const audio = kind === "microphone";
      const current = () => (audio ? micTrack() : ownCamera(live));
      let source: MediaStreamTrack | undefined;
      let busy = false;
      let pending = false;
      const bind = (next?: MediaStreamTrack) => {
        if (next === source) return;
        for (const event of ["mute", "unmute", "ended"]) {
          source?.removeEventListener?.(event, changed);
          next?.addEventListener?.(event, changed);
        }
        source = next;
      };
      const valid = () => active(kind) && !page?.hidden;
      type Local = LiveKit.LocalAudioTrack | LiveKit.LocalVideoTrack;
      const restart = async (track: Local) => {
        const deviceId = track.getSourceTrackSettings().deviceId;
        const size = { resolution: resolution(options.get().quality) };
        try {
          if (audio)
            await track.restartTrack(
              audioCapture(options.get(), options.phone, deviceId || input()),
            );
          else
            await track.restartTrack(
              deviceId
                ? { ...size, deviceId: { exact: deviceId } }
                : cameraOptions(),
            );
        } catch (error) {
          if (denied(error)) throw error;
          if (!valid() || track !== current()) return;
          await track.restartTrack(
            audio ? audioCapture(options.get(), options.phone, "") : size,
          );
        }
        if (room !== live || current() !== track) {
          track.stop();
          return;
        }
        if (!enabled(kind)) {
          if (!audio || !holdsMic()) track.stop();
          else await applyMic();
          return;
        }
        if (track.isMuted && valid()) await track.unmute();
        if (audio) reportMic();
        else if (active(kind)) {
          refresh();
          const camera = ownCamera(live);
          if (camera) playAgain(camera);
        }
      };
      const publishAgain = async (track: Local) => {
        const person = live.localParticipant;
        await person.unpublishTrack(track, false);
        try {
          if (
            !valid() ||
            current() ||
            (!audio &&
              options.get().background !== "none" &&
              !track.getProcessor()?.processedTrack)
          ) {
            track.stop();
            return;
          }
          await person.publishTrack(track, audio ? {} : cameraPublish());
          if (!active(kind)) {
            track.stop();
            await person.unpublishTrack(track, true);
          }
        } catch (error) {
          track.stop();
          throw error;
        }
      };
      const refused = async (error: unknown) => {
        if (!denied(error) || !active(kind)) return;
        const track = current();
        reset(kind);
        if (audio) {
          chosen = null;
          showRoute();
          set({ micOn: false, mic: null, micProblem: micMessage(error) });
        } else {
          const problem = cameraMessage(error);
          set({
            cameraOn: false,
            videoProblem: problem,
            cameraWarning: problem,
          });
        }
        // A stopped publication can still look enabled to LiveKit.
        if (track) {
          track.stop();
          await live.localParticipant
            .unpublishTrack(track, true)
            .catch(() => undefined);
          if (room === live) refresh();
        }
      };
      const inspect = async () => {
        if (room !== live || get().status !== "connected") return;
        if (busy) {
          pending = true;
          return;
        }
        if (!enabled(kind)) {
          bind();
          watches[kind] = {};
          return;
        }
        if (audio ? applying || switching : changing) return;
        const track = current();
        const pipeline = audio ? pipelineOf(micTrack()) : undefined;
        const output = track?.mediaStreamTrack;
        bind(
          pipeline?.input?.() ?? (track && cameraSources.get(track)) ?? output,
        );
        if (audio) meter.follow(output);
        const before = watches[kind];
        const hidden = !!page?.hidden;
        const now = Date.now();
        const raw = pipeline?.read?.();
        const level = audio ? meter.read() : undefined;
        const stopped =
          !track || track.isMuted || source?.readyState === "ended";
        const held = !stopped && !!source?.muted;
        busy = true;
        try {
          const report = await track
            ?.getRTCStatsReport?.()
            .catch(() => undefined);
          if (
            !active(kind) ||
            current() !== track ||
            watches[kind] !== before ||
            !!page?.hidden !== hidden
          )
            return;
          const rows = report ? Array.from(report.values()) : [];
          const stats = outgoing(
            kind,
            rows,
            track?.sender?.getParameters?.().encodings ?? [],
          );
          const result = check(before, {
            ...stats,
            now,
            hidden,
            // LiveKit pauses what the system holds back, and goes on by itself.
            stopped:
              stopped || (!held && !stats.idle && !!track?.isUpstreamPaused),
            held,
            raw: raw
              ? (raw.peak ?? (before.quiet !== undefined ? 0 : undefined))
              : level,
            silentPipeline:
              level === 0 &&
              !!raw &&
              (raw.speech >= 0.25 || raw.peak === undefined),
          });
          const { watch, action, missed } = result;
          watches[kind] = watch;
          if (missed && options.phone) {
            const both =
              get().notice?.startsWith("While") &&
              !get().notice?.includes(kind);
            notice(
              `While you were in another app, your phone kept the ${both ? "microphone and camera" : kind} off.`,
            );
          }
          warning(kind, !!watch.failed);
          if (
            !valid() ||
            !action ||
            action === "warn" ||
            watches[kind] !== watch
          )
            return;
          if (action === "connect") return reconnect();
          if (!track) {
            if (audio) await applyMic();
            else await setCamera(true, true);
            return;
          }
          if (action === "plain") {
            if (pipeline && pipeline === pipelineOf(micTrack())) {
              await track.stopProcessor();
              reportMic();
            }
            return;
          }
          if (action === "restart") await restart(track);
          else await publishAgain(track);
        } catch (error) {
          // A failed attempt still counts. The next reading decides what
          // follows, but nobody is asked for permission again and again.
          await refused(error);
        } finally {
          busy = false;
          if (pending || hidden !== !!page?.hidden) {
            pending = false;
            changed();
          }
        }
      };
      const changed = () => void inspect();
      /** Somebody tapped "Try again": at once, not after another look. */
      const retry = async () => {
        const track = current();
        if (!track || busy || !valid()) return changed();
        busy = true;
        watches[kind] = { step: 1, wait: Date.now() + 4000 };
        await restart(track).catch(refused);
        busy = false;
        changed();
      };
      return { changed, retry, close: () => bind() };
    };
    const mic = observe("microphone");
    const camera = observe("camera");
    retryWatch = (kind) => void (kind === "camera" ? camera : mic).retry();
    const tick = () => {
      if (get().status === "connected") muteAfterGap();
      mic.changed();
      camera.changed();
    };
    const visibility = () => {
      clearTimeout(grace);
      if (!page.hidden) {
        meter.resume();
        grace = setTimeout(tick, 1500);
      }
      tick();
    };
    page?.addEventListener?.("visibilitychange", visibility);
    const interval = setInterval(tick, 2000);
    stopWatching = () => {
      retryWatch = undefined;
      clearInterval(interval);
      clearTimeout(grace);
      page?.removeEventListener?.("visibilitychange", visibility);
      mic.close();
      camera.close();
      meter.follow();
    };
  };
  const setMicrophone = (on: boolean) => {
    reset("microphone");
    set({ micOn: on, micProblem: null });
    return applyMic();
  };
  return {
    setMicrophone,
    setCamera,
    setScreen,
    receive,
    async resume() {
      muteAfterGap();
      await Promise.all([applyMic(), setCamera(get().cameraOn, true)]);
    },
    async start() {
      lastCheck = Date.now();
      micId = input();
      receiveAll();
      watchRoom(joined, reconnect);
      void seeRoutes();
      await this.resume();
    },
    playTrack(track: LiveKit.RemoteTrack) {
      others.set(track, track.mediaStreamTrack);
      if (relay) relay.hear(others.values());
      else play(track);
      listenToOthers();
    },
    removeTrack(track: LiveKit.RemoteTrack) {
      others.delete(track);
      relay?.hear(others.values());
      listenToOthers();
      stopPlaying(track);
    },
    close() {
      room = null;
      unsubscribe();
      stopWatching?.();
      clearTimeout(noticeTimer);
      for (const player of players) player.remove();
      players.clear();
      others.clear();
      relay?.close();
    },
    echo: () => pipelineOf(micTrack())?.echo() ?? null,
    async connection(first = false) {
      const live = room;
      if (!live || get().status !== "connected")
        return "Join a call to check your connection.";
      const read = async (track?: LiveKit.LocalTrack) => {
        if (!track || track.isMuted || track.isUpstreamPaused) return [];
        const report = await track.getRTCStatsReport().catch(() => undefined);
        return report ? Array.from(report.values()) : [];
      };
      const [incoming] = others.keys();
      const [audio, video, coming] = await Promise.all([
        read(micTrack()),
        read(ownCamera(live)),
        incoming?.getRTCStatsReport?.().catch(() => undefined),
      ]);
      if (room !== live) return "";
      const result = connection(
        audio,
        video,
        first ? [] : previous,
        coming ? Array.from(coming.values()) : [],
      );
      previous = [...audio, ...video];
      return result;
    },
    testOutput: () =>
      speakers.way === "output" ? (chosen?.id ?? "") : output(),

    refreshDevices: seeRoutes,
    async testMic(on: boolean) {
      testing = on;
      if (on) reset("microphone");
      // A shared browser tab can carry the playback even with the mic off.
      const tab = room?.localParticipant.getTrackPublication(
        "screen_share_audio" as LiveKit.Track.Source,
      )?.audioTrack?.mediaStreamTrack;
      if (on && tab?.enabled) {
        silencedTab = tab;
        tab.enabled = false;
      } else if (!on) {
        if (tab && silencedTab === tab) tab.enabled = true;
        silencedTab = undefined;
      }

      await applyMic();
      if (on && room?.localParticipant.isMicrophoneEnabled)
        throw new Error("Still sending");
    },
    hideMicHint: () => set({ micUsed: true }),
    retry(kind: Medium) {
      if (get().status !== "connected" || globalThis.document?.hidden) return;
      reset(kind);
      if (kind === "camera" && !get().cameraOn) void setCamera(true);
      else if (kind === "microphone" && !get().micOn) void setMicrophone(true);
      else retryWatch?.(kind);
    },
    setRoute,
    /** What the phone offers for that, for the voice settings. */
    routeReport: async (): Promise<string> =>
      routeLine(
        speakers.way,
        await speakers.list().catch(() => []),
        routeError,
      ),
  };
}
