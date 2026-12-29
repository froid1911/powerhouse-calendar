import {
  type CSSProperties,
  type ReactNode,
  useEffectEvent,
  useSyncExternalStore,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  audioCapture,
  available,
  type Device,
} from "../../lib/call/call-devices.js";
import { meter, testRecording, testSound } from "../../lib/call/call-test.js";
import {
  addPicture,
  backgroundsWork,
  listPictures,
  removePicture,
  type Background,
  type BackgroundPicture,
} from "../../lib/call/background.js";
import { echoLine } from "../../lib/call/echo-report.js";
import { useVoiceOptions, voiceOptions } from "../../lib/call/voice-options.js";
import {
  preview as startPreview,
  speakers,
  micMessage,
  type MicReport,
} from "../../lib/call/room-media.js";
import { callMedia, getCall, subscribeCall } from "../../lib/livekit.js";
import { Icon } from "../icons.js";
import { Button, Field, Dialog, Select } from "../ui.js";
import { LayoutChoice } from "./CallLayout.js";
import { Toggle } from "./Toggle.js";
import { Video } from "./VideoTile.js";
import type { LocalVideoTrack } from "livekit-client";
const useCall = () => useSyncExternalStore(subscribeCall, getCall, getCall);
function Note({ children }: { children: ReactNode }) {
  return (
    <p className="mb-3 text-[13px] leading-5 text-(--cal-dim)">{children}</p>
  );
}
function Heading({ children }: { children: ReactNode }) {
  return <h3 className="my-3 font-medium">{children}</h3>;
}
export function useCameraPreview(on: boolean, onLive: () => void) {
  const { camera, quality, background } = useVoiceOptions();
  const [track, setTrack] = useState<LocalVideoTrack | null>(null);
  const [error, setError] = useState<string | null>(null);
  const live = useEffectEvent(onLive);
  useEffect(() => {
    if (!on) return;
    const stop = startPreview((next, message) => {
      setTrack(next);
      setError(message ?? null);
      if (next) live();
    });
    return () => {
      stop();
      setTrack(null);
      setError(null);
    };
  }, [on, camera, quality, background]);
  return { track: on ? track : null, error: on ? error : null };
}

const said = (value: boolean | string | undefined) =>
  value === undefined ? "unknown" : value === true ? "on" : value || "off";

/** How often the guard's measure is read while it is on show. */
const ECHO_MS = 1000;

function Report({
  mic,
  phone,
  guard,
}: {
  mic: MicReport;
  phone: boolean;
  /** The echo guard is switched on. */
  guard: boolean;
}) {
  const [echo, setEcho] = useState(() => callMedia()?.echo() ?? null);
  useEffect(() => {
    if (!mic.guard) return undefined;
    const read = () => setEcho(callMedia()?.echo() ?? null);
    read();
    const reading = setInterval(read, ECHO_MS);
    return () => clearInterval(reading);
  }, [mic.guard]);
  return (
    <>
      Echo cancellation: {said(mic.echoCancellation)}. Browser's noise
      suppression: {said(mic.noiseSuppression)}. Volume control:{" "}
      {said(mic.autoGainControl)}.{" "}
      {phone ? (
        <span data-echo-report className="text-(--cal-dim)">
          {echoLine(mic.guard ? echo : null, { on: mic.guard, wanted: guard })}
        </span>
      ) : (
        `Background noise: ${mic.denoise ? "suppressed" : "not suppressed"}.`
      )}
    </>
  );
}

/** Which speakers a phone lets the app choose from, should that not work. */
function Speakers() {
  const { routes, route, status: phase } = useCall();
  const [line, setLine] = useState("");
  useEffect(() => {
    void callMedia()?.routeReport().then(setLine);
  }, [routes, route, phase]);
  return (
    <p
      data-route-report
      className="mt-3 text-[13px] leading-5 text-(--cal-dim)"
    >
      {line}
    </p>
  );
}

const { phone, set } = voiceOptions;

function DeviceList({
  kind,
  devices,
}: {
  kind: MediaDeviceKind;
  devices: Device[];
}) {
  const [key, label] = (
    {
      audioinput: ["microphone", "Microphone"],
      audiooutput: ["speaker", "Speaker"],
      videoinput: ["camera", "Camera"],
    } as const
  )[kind];
  const id = useVoiceOptions()[key];
  const selected = available(devices, kind, id);
  return (
    <>
      <Field label={label}>
        <Select
          value={selected}
          onChange={(e) => set({ [key]: e.target.value })}
        >
          <option value="">Default</option>
          {devices
            .filter(
              (d) => d.kind === kind && d.deviceId && d.deviceId !== "default",
            )
            .map((d, i) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label || `${label} ${i + 1}`}
              </option>
            ))}
        </Select>
      </Field>
      {id && !selected && (
        <Note>
          Using Default until your {key} comes back.{" "}
          <button
            type="button"
            className="underline"
            onClick={() => set({ [key]: "" })}
          >
            Keep Default
          </button>
        </Note>
      )}
    </>
  );
}

type Devices = { devices: Device[]; refresh: () => void };

function Microphone({ devices, refresh }: Devices) {
  const options = useVoiceOptions();
  const { guard, echo, gain, noise, volume } = options;
  const { mic, status: phase, route, micHeld, micProblem, micOn } = useCall();

  const [asked, ask] = useState(0);
  const [level, showLevel] = useState(0);
  const [stream, ready] = useState<MediaStream>();
  const [problem, warn] = useState("");
  const [step, show] = useState("");
  const [busy, testing] = useState(false);
  const cancel = useRef<() => void>(undefined);
  const android = speakers.way === "microphone" && phase === "connected";
  const id = android
    ? micHeld
      ? (route?.id ?? "")
      : ""
    : available(devices, "audioinput", options.microphone);
  const named = devices.some((d) => d.kind === "audioinput" && d.label);
  const checking = phase === "connected" && micOn;
  // Once the browser allows it, the level moves as soon as one looks.
  const active = (asked > 0 || (named && !micProblem)) && !checking;
  const live = checking && !!mic;
  useEffect(() => () => cancel.current?.(), [id, echo, gain, noise, phase]);
  useEffect(() => {
    if (checking) ask(0);
  }, [checking]);
  const open = useCallback(
    () =>
      navigator.mediaDevices.getUserMedia({
        audio: audioCapture(voiceOptions.get(), phone, id),
      }),
    [id],
  );
  useEffect(() => {
    if (!active) return;
    if (!navigator.mediaDevices) {
      warn("This browser cannot open the microphone.");
      return;
    }
    let closed = false;
    let stop: (() => void) | undefined;
    let local: MediaStream | undefined;
    warn("");
    void open()
      .then((next) => {
        if (closed) {
          next.getTracks().forEach((t) => t.stop());
          return;
        }
        local = next;
        ready(next);
        refresh();
        stop = meter(next, showLevel);
      })
      .catch((error) => {
        if (!closed) warn(micMessage(error));
      });
    return () => {
      closed = true;
      cancel.current?.();
      stop?.();
      local?.getTracks().forEach((t) => t.stop());
      ready(undefined);
      showLevel(0);
    };
  }, [active, asked, open, echo, gain, noise, refresh]);

  const actual = stream?.getAudioTracks()[0].getSettings();
  return (
    <>
      {!android && <DeviceList kind="audioinput" devices={devices} />}
      {android && <Note>Choose your microphone under Speaker.</Note>}
      <div className="mb-3 flex items-center gap-3">
        <div
          role="meter"
          aria-label="Microphone level"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={live ? undefined : Math.round(level * 100)}
          data-call-level={live || undefined}
          // In a call the level of what is sent is drawn; see call-meter.ts.
          style={live ? {} : ({ "--level": level } as CSSProperties)}
          className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-(--cal-surface)"
        >
          <div
            className="h-full origin-left rounded-full bg-(--cal-accent)"
            style={{ transform: "scaleX(var(--level, 0))" }}
          />
        </div>
        {stream || live || busy ? (
          <Button
            variant="primary"
            onClick={() => {
              if (busy) cancel.current?.();
              else
                cancel.current = testRecording(
                  stream ?? open,
                  callMedia()?.testOutput() ?? voiceOptions.get().speaker,
                  volume,
                  callMedia()?.testMic ?? (async () => {}),
                  (message, running) => {
                    show(message);
                    testing(running);
                  },
                );
            }}
          >
            {busy ? "Stop" : "Test"}
          </Button>
        ) : (
          <Button
            variant="primary"
            disabled={checking || (active && !problem)}
            onClick={() => ask((n) => n + 1)}
          >
            {named ? "Try again" : "Allow the microphone"}
          </Button>
        )}
      </div>
      <div role="status">
        <Note>
          {step ||
            problem ||
            micProblem ||
            "Test records 4 seconds and plays them back. Nobody else hears it."}
        </Note>
      </div>
      <Toggle
        label="Suppress background noise"
        checked={noise}
        onChange={(on) => set(phone ? { noise: on } : { denoise: on })}
      />
      <Toggle
        label="Echo cancellation"
        checked={echo}
        onChange={(echo) => set({ echo })}
      />
      <Toggle
        label="Adjust the volume automatically"
        checked={gain}
        onChange={(gain) => set({ gain })}
      />
      {phone && (
        <>
          <Toggle
            label="Echo guard"
            checked={guard}
            onChange={(guard) => set({ guard })}
          />
          <Note>
            Turns your microphone down while others speak, so they don't hear
            themselves. Speak up to be heard over them.
          </Note>
        </>
      )}
      <p
        data-mic-report
        className="mt-4 border-t border-(--cal-line) pt-3 text-[13px] leading-5 text-(--cal-dim)"
      >
        {mic ? (
          <Report mic={mic} phone={phone} guard={guard} />
        ) : actual ? (
          <Report
            mic={{
              guard: false,
              denoise: false,
              echoCancellation: actual.echoCancellation,
              noiseSuppression: actual.noiseSuppression,
              autoGainControl: actual.autoGainControl,
            }}
            phone={phone}
            guard={false}
          />
        ) : phase === "connected" ? (
          "Unmute to see what your microphone goes through."
        ) : (
          "Join a call and unmute to see what your microphone goes through."
        )}
      </p>
    </>
  );
}

function Speaker({ devices }: Devices) {
  const { volume } = useVoiceOptions();
  const { route, routes, routeProblem } = useCall();
  const [problem, warn] = useState("");
  return (
    <>
      {!phone &&
        typeof HTMLMediaElement !== "undefined" &&
        "setSinkId" in HTMLMediaElement.prototype && (
          <DeviceList kind="audiooutput" devices={devices} />
        )}
      {phone &&
        (routes.length ? (
          <Field label="Play the call on">
            <Select
              value={route?.id ?? ""}
              onChange={(e) => {
                const next = routes.find((r) => r.id === e.target.value);
                if (next) void callMedia()?.setRoute(next);
              }}
            >
              {routes.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </Select>
          </Field>
        ) : (
          <Note>
            Where available, speaker choices appear in a call after microphone
            access.
          </Note>
        ))}
      <Field label={`Volume · ${Math.round(volume * 100)}%`}>
        <input
          type="range"
          min="0"
          max="100"
          value={Math.round(volume * 100)}
          className="w-full accent-(--cal-accent)"
          onChange={(e) => set({ volume: e.target.valueAsNumber / 100 })}
        />
      </Field>
      <Button
        variant="primary"
        onClick={() => {
          warn("");
          void testSound(
            callMedia()?.testOutput() ?? voiceOptions.get().speaker,
            volume,
          ).catch(() => warn("Couldn't play the test sound."));
        }}
      >
        Play a test sound
      </Button>
      <p role="status">{problem || routeProblem}</p>
      {phone && <Speakers />}
    </>
  );
}

type LobbyPreview = ReturnType<typeof useCameraPreview>;
function Preview({
  refresh,
  lobby,
}: {
  refresh: () => void;
  lobby?: LobbyPreview;
}) {
  const { people, cameraOn, videoProblem } = useCall();
  const { mirror } = useVoiceOptions();
  const feed = people.find((p) => p.isLocal)?.camera;
  const local = useCameraPreview(!lobby && !cameraOn && !videoProblem, refresh);
  const track = feed ?? (lobby ?? local).track;
  return (
    <div className="sticky top-0 z-10 bg-(--cal-raised) pb-1">
      {track && (
        <Video
          track={track}
          className={`mx-auto mb-2 aspect-video w-full max-h-[34dvh] rounded-xl bg-(--cal-surface) object-contain ${mirror && track.mediaStreamTrack.getSettings().facingMode !== "environment" ? "-scale-x-100" : ""}`}
        />
      )}
      <div role="status">
        <Note>
          {(lobby ?? local).error ||
            videoProblem ||
            (feed
              ? "Your camera is on in the call."
              : "Only you can see this preview.")}
        </Note>
      </div>
    </div>
  );
}
function Camera({ devices }: Devices) {
  const { mirror, quality } = useVoiceOptions();
  return (
    <>
      <DeviceList kind="videoinput" devices={devices} />
      <Toggle
        label="Mirror my own picture"
        checked={mirror}
        onChange={(mirror) => set({ mirror })}
      />
      <Field label="What I send">
        <Select
          value={quality}
          onChange={(e) => set({ quality: e.target.value as typeof quality })}
        >
          <option value="auto">Automatic (up to 720p)</option>
          <option value="1080">Full HD 1080p</option>
          <option value="720">HD 720p</option>
          <option value="480">Standard 480p</option>
          <option value="240">Saves data 240p</option>
        </Select>
      </Field>
    </>
  );
}

function Backgrounds() {
  const { background } = useVoiceOptions();
  const [pictures, list] = useState<BackgroundPicture[]>([]);
  const [problem, warn] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const works = backgroundsWork();
  useEffect(() => {
    if (works)
      void listPictures()
        .then(list)
        .catch(() => warn("Couldn't load pictures."));
  }, [works]);
  if (!works)
    return (
      <Note>
        This browser can't change your background.{" "}
        {background !== "none" && (
          <button
            type="button"
            className="underline"
            onClick={() => set({ background: "none" })}
          >
            Use None
          </button>
        )}
      </Note>
    );
  const tile = (key: Background, name: string, thumb?: string) => (
    <button
      type="button"
      key={key}
      aria-pressed={background === key}
      onClick={() => {
        warn("");
        set({ background: key });
      }}
      className={`min-h-16 w-full overflow-hidden rounded-lg border-2 bg-(--cal-soft) text-sm ${background === key ? "border-(--cal-accent)" : "border-transparent"}`}
    >
      {thumb ? (
        <img
          alt={name}
          src={thumb}
          className="aspect-video w-full object-cover"
        />
      ) : (
        name
      )}
    </button>
  );
  return (
    <>
      <div className="mb-3 grid grid-cols-3 gap-2 sm:grid-cols-4!">
        {tile("none", "None")}
        {tile("blur-light", "Slightly blurred")}
        {tile("blur-strong", "Blurred")}
        {pictures.map((p) => (
          <div key={p.id}>
            {tile(`picture:${p.id}`, p.name, p.thumb)}
            {p.own && (
              <button
                type="button"
                className="text-sm underline"
                aria-label={`Remove ${p.name}`}
                onClick={() => {
                  if (background === `picture:${p.id}`) {
                    warn(
                      "Choose a different background before removing this one.",
                    );
                    return;
                  }
                  void removePicture(p.id)
                    .then(() =>
                      list((items) => items.filter((item) => item.id !== p.id)),
                    )
                    .catch(() => warn("Couldn't remove the picture."));
                }}
              >
                Remove
              </button>
            )}
          </div>
        ))}
      </div>
      <input
        hidden
        ref={input}
        type="file"
        accept="image/*"
        aria-label="Add a picture"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file)
            void addPicture(file)
              .then((p) => {
                list((items) => [...items, p]);
                set({ background: `picture:${p.id}` });
              })
              .catch(() => warn("Couldn't add this picture."));
        }}
      />
      <Button variant="primary" onClick={() => input.current?.click()}>
        Add a picture
      </Button>
      <p role="status">{problem}</p>
    </>
  );
}

function General() {
  const { smooth, receive } = useVoiceOptions();
  const { status: phase } = useCall();
  const [line, show] = useState("");
  useEffect(() => {
    let closed = false;
    let pending = false;
    const read = (first = false) => {
      if (pending) return;
      pending = true;
      void (
        callMedia()?.connection(first) ??
        Promise.resolve("Join a call to check your connection.")
      )
        .then((value) => {
          if (!closed) show(value);
        })
        .finally(() => {
          pending = false;
        });
    };
    read(true);
    const timer = phase === "connected" ? setInterval(read, 2000) : undefined;
    return () => {
      closed = true;
      clearInterval(timer);
    };
  }, [phase]);
  return (
    <>
      <Field label="What I receive">
        <Select
          value={receive}
          onChange={(e) => set({ receive: e.target.value as typeof receive })}
        >
          <option value="auto">Automatic</option>
          <option value="small">Saves data (small pictures)</option>
          <option value="sound">Sound only</option>
        </Select>
      </Field>
      <Field label="Sharing my screen">
        <Select
          value={smooth ? "motion" : "text"}
          onChange={(e) => set({ smooth: e.target.value === "motion" })}
        >
          <option value="text">Sharp text (15 pictures a second)</option>
          <option value="motion">Smooth motion (30 pictures a second)</option>
        </Select>
      </Field>
      <Heading>Connection</Heading>
      <Note>{line}</Note>
    </>
  );
}

const tabs = [
  ["Microphone", "mic"],
  ["Speaker", "speaker"],
  ["Camera", "video"],
  ["Background", "image"],
  ["Layout", "layout"],
  ["General", "settings"],
] as const;
type Page = (typeof tabs)[number][0];
export function useDevices() {
  const [devices, list] = useState<Device[]>([]);
  const refresh = useCallback(() => {
    void navigator.mediaDevices
      ?.enumerateDevices()
      .then(list)
      .catch(() => list([]));
    void callMedia()?.refreshDevices();
  }, []);
  useEffect(() => {
    refresh();
    navigator.mediaDevices?.addEventListener("devicechange", refresh);
    return () =>
      navigator.mediaDevices?.removeEventListener("devicechange", refresh);
  }, [refresh]);
  return { devices, refresh };
}
export function CallSettings({
  onClose,
  onLayout,
  lobby,
}: {
  onClose: () => void;
  /** A layout was chosen. */
  onLayout?: () => void;
  lobby?: LobbyPreview;
}) {
  const [page, choose] = useState<Page>("Microphone");
  const props = useDevices();
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (panel.current) panel.current.scrollTop = 0;
  }, [page]);
  return (
    <Dialog
      title="Call settings"
      className="cal-app max-w-[820px] [&_button]:min-h-11 [&_button]:min-w-11 [&_select]:min-h-11 [&_input[type=range]]:min-h-11"
      onClose={onClose}
    >
      <div className="flex h-[min(560px,65dvh)] gap-6 max-md:flex-col! max-md:gap-3!">
        <div
          role="tablist"
          aria-label="Call settings"
          className="flex w-36 shrink-0 flex-col gap-1 max-md:w-full! max-md:flex-row!"
        >
          {tabs.map(([name, icon], index) => (
            <button
              type="button"
              key={name}
              role="tab"
              aria-label={name}
              title={name}
              tabIndex={name === page ? 0 : -1}
              aria-selected={name === page}
              onClick={() => choose(name)}
              onKeyDown={(e) => {
                const by = {
                  ArrowLeft: -1,
                  ArrowRight: 1,
                  ArrowDown: 1,
                  ArrowUp: -1,
                }[e.key];
                if (!by) return;
                e.preventDefault();
                const i = (index + by + tabs.length) % tabs.length;
                choose(tabs[i][0]);
                e.currentTarget.parentElement
                  ?.querySelectorAll("button")
                  [i].focus();
              }}
              className={`flex min-h-11 min-w-0! items-center gap-2 rounded-md px-2 text-sm font-medium max-md:flex-1! max-md:justify-center! ${page === name ? "bg-(--cal-soft) text-(--cal-ink)" : "text-(--cal-dim) hover:bg-(--cal-hover)!"}`}
            >
              <Icon name={icon} className="text-lg" />
              <span className="max-md:hidden!">{name}</span>
            </button>
          ))}
        </div>
        <div
          role="tabpanel"
          aria-label={page}
          className="min-h-0 space-y-3 min-w-0 flex-1 overflow-y-auto px-1 text-sm [overflow-wrap:anywhere]"
          ref={panel}
        >
          <div className="mb-3 md:hidden!">
            <Heading>{page}</Heading>
          </div>
          {page === "Microphone" && <Microphone {...props} />}
          {page === "Speaker" && <Speaker {...props} />}
          {(page === "Camera" || page === "Background") && (
            <Preview lobby={lobby} refresh={props.refresh} />
          )}
          {page === "Camera" && <Camera {...props} />}
          {page === "Background" && <Backgrounds />}
          {page === "Layout" && <LayoutChoice onChoose={onLayout} />}
          {page === "General" && <General />}
        </div>
      </div>
    </Dialog>
  );
}
