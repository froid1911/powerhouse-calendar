/** Before the call: who one is, what the others will see, and the wait. */
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { CameraCheck } from "../calendar/components/meeting/CameraCheck.js";
import {
  useCameraPreview,
  useDevices,
} from "../calendar/components/meeting/CallSettings.js";
import { Icon } from "../calendar/components/icons.js";
import {
  Button,
  Field,
  Input,
  Notice,
  Spinner,
} from "../calendar/components/ui.js";
import { audioCapture, available } from "../calendar/lib/call/call-devices.js";
import { micMessage } from "../calendar/lib/call/room-media.js";
import {
  useVoiceOptions,
  voiceOptions,
} from "../calendar/lib/call/voice-options.js";
import { loadLiveKit } from "../calendar/lib/livekit.js";
import type { Card } from "./lib/guest-api.js";
import type { Devices } from "./lib/keep.js";
import { keptFor, PROBLEMS, type Message } from "./lib/words.js";
import type { Visit, VisitState } from "./lib/visit.js";
import { when } from "./lib/when.js";

/** A mail program's own small browser may have neither. */
const HAS_DEVICES = typeof navigator.mediaDevices?.getUserMedia === "function";
const CAN_CALL = typeof RTCPeerConnection === "function";

/** For the picture's colour before the server has given them an id. */
const ME = "guest";

/**
 * The browser asks for the microphone while they press the button, not later
 * in the call, when they may be looking elsewhere. Nothing is recorded.
 */
async function allowMicrophone(id: string): Promise<string | null> {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: audioCapture(voiceOptions.get(), voiceOptions.phone, id),
    });
    for (const track of stream.getTracks()) track.stop();
    return null;
  } catch (error) {
    return micMessage(error).replace(
      /[:,] (then|try) unmut(e|ing)( again)?\./,
      ".",
    );
  }
}

/** A phone that goes to sleep stops asking, and they lose their place. */
function useAwake(on: boolean): void {
  useEffect(() => {
    if (!on || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | undefined;
    let isOver = false;
    const hold = () => {
      if (document.hidden) return;
      navigator.wakeLock.request("screen").then(
        (held) => {
          lock = held;
          if (isOver) void held.release();
        },
        () => undefined,
      );
    };
    hold();
    document.addEventListener("visibilitychange", hold);
    return () => {
      isOver = true;
      document.removeEventListener("visibilitychange", hold);
      void lock?.release();
    };
  }, [on]);
}

/** Moves a screen reader to what is new, once the button they pressed is gone. */
export function Heading({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <h2
      ref={ref}
      tabIndex={-1}
      className="text-xl leading-snug font-medium outline-none!"
    >
      {children}
    </h2>
  );
}

export function Meeting({
  card,
  label = "Video call",
  children,
}: {
  card: Card;
  label?: string;
  children?: ReactNode;
}) {
  const time = when(card);
  return (
    <header>
      <p className="text-sm font-medium text-(--cal-accent)">{label}</p>
      <h1 className="mt-1 text-3xl leading-tight font-medium [overflow-wrap:anywhere] max-md:text-2xl!">
        {card.title || "Meeting"}
      </h1>
      {time && (
        <p className="mt-2 text-pretty text-(--cal-dim)">
          {time}
          {!card.allDay && " your\u00a0time"}
        </p>
      )}
      {children}
    </header>
  );
}

/** In place of the picture, where there is no camera to be had. */
function OtherBrowser() {
  const [copied, setCopied] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const copy = () => {
    const byHand = () => field.current?.select();
    if (!navigator.clipboard) return byHand();
    navigator.clipboard
      .writeText(location.href)
      .then(() => setCopied(true), byHand);
  };
  return (
    <section className="rounded-3xl bg-(--cal-soft) p-6 text-(--cal-on-soft)">
      <h2 className="text-xl font-medium">
        Open this link in Safari or Chrome.
      </h2>
      <p className="mt-2 text-sm">
        The browser you are in has no camera and microphone. Mail and chat apps
        often open links in a small one of their own.
      </p>
      <Input
        ref={field}
        readOnly
        aria-label="The link"
        value={location.href}
        onFocus={(focus) => focus.target.select()}
        className="mt-4 h-12! text-base!"
      />
      <Button
        variant="primary"
        icon={copied ? "check" : "copy"}
        className="mt-3 h-12! text-base!"
        onClick={copy}
      >
        {copied ? "Link copied" : "Copy the link"}
      </Button>
      <p role="status" className="sr-only">
        {copied && "Link copied"}
      </p>
    </section>
  );
}

export function Door({
  visit,
  state,
  name,
  setName,
  onDevices,
}: {
  visit: Visit;
  state: VisitState;
  name: string;
  setName: (name: string) => void;
  /** With which devices they go into the call, as chosen here. */
  onDevices: (devices: Devices) => void;
}) {
  const { view, asking, isOffline } = state;
  const { joinMic, joinCamera, microphone } = useVoiceOptions();
  const { devices, refresh } = useDevices();
  const preview = useCameraPreview(HAS_DEVICES && joinCamera, refresh);
  const [micProblem, setMicProblem] = useState<string | null>(null);
  const [nameMissing, setNameMissing] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const isWaiting = view.at === "waiting";
  useAwake(isWaiting && voiceOptions.phone);

  const cameraOn = HAS_DEVICES && joinCamera && !preview.error;
  const micOn = HAS_DEVICES && joinMic;
  useEffect(() => onDevices({ micOn, cameraOn }), [onDevices, micOn, cameraOn]);

  // On a phone the keyboard would cover what the page is about.
  useEffect(() => {
    if (matchMedia("(pointer: fine)").matches && !field.current?.value)
      field.current?.focus();
  }, []);

  if (view.at !== "door" && view.at !== "welcome" && !isWaiting) return null;

  function press(event: FormEvent) {
    event.preventDefault();
    if (asking) return;
    if (view.at !== "welcome" && !name.trim()) {
      setNameMissing(true);
      field.current?.focus();
      return;
    }
    if (micOn)
      void allowMicrophone(available(devices, "audioinput", microphone)).then(
        setMicProblem,
      );
    // Large, and wanted the moment somebody lets them in.
    void loadLiveKit().catch(() => undefined);
    if (view.at === "welcome") visit.enter();
    else void visit.ask(name.trim());
  }

  const problem = nameMissing
    ? PROBLEMS.NAME
    : state.problem && PROBLEMS[state.problem];

  return (
    <main className="mx-auto grid min-h-dvh w-full max-w-5xl content-center gap-x-14 gap-y-5 px-4 py-5 md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] md:gap-y-7">
      <div className="md:col-start-2 md:self-end">
        <Meeting card={view.card} />
      </div>
      <div className="md:col-start-1 md:row-span-2 md:row-start-1 md:self-center">
        {HAS_DEVICES ? (
          <CameraCheck
            id={ME}
            name={name || "Guest"}
            live
            joining={false}
            preview={preview}
            devices={devices}
            pictureClass="cal-stage guest-picture"
            devicesClass="max-md:hidden!"
          />
        ) : (
          <OtherBrowser />
        )}
      </div>
      <div className="md:col-start-2 md:self-start">
        {isWaiting ? (
          <div className="space-y-4">
            <div role="status" className="space-y-1">
              <Heading>
                {view.teamIsHere
                  ? "The team knows you're here"
                  : "Nobody from the team is here yet"}
              </Heading>
              <p className="text-(--cal-dim)">
                {view.teamIsHere
                  ? "Somebody will let you in soon."
                  : "They see you as soon as they join."}{" "}
                {voiceOptions.phone
                  ? "Keep this page open."
                  : "You can use another tab meanwhile: the title of this one says when you're in."}
              </p>
            </div>
            <Spinner
              label={
                isOffline
                  ? "No connection. Trying again…"
                  : `Waiting as ${name}`
              }
            />
            {micProblem && (
              <Notice>{`${micProblem} You can also join and only listen.`}</Notice>
            )}
            <Button className="h-11!" onClick={() => visit.leave()}>
              Stop waiting
            </Button>
          </div>
        ) : (
          <form noValidate className="space-y-4" onSubmit={press}>
            {view.at === "welcome" ? (
              <p>
                <strong className="block font-medium">
                  The team has let you in already.
                </strong>
                <span className="text-(--cal-dim)">
                  Check your camera and microphone, then join.
                </span>
              </p>
            ) : (
              <Field label="Your name">
                <Input
                  ref={field}
                  required
                  maxLength={40}
                  autoComplete="name"
                  enterKeyHint="go"
                  aria-invalid={nameMissing || undefined}
                  aria-describedby="guest-name-problem"
                  value={name}
                  onChange={(change) => {
                    setName(change.target.value);
                    setNameMissing(false);
                  }}
                  className="h-12! border-(--cal-dim)! text-base!"
                />
              </Field>
            )}
            <div id="guest-name-problem">
              {problem && <Notice>{problem}</Notice>}
            </div>
            {CAN_CALL && (
              <Button
                type="submit"
                variant={HAS_DEVICES ? "primary" : "outline"}
                className="h-12! px-8! text-base! max-md:w-full"
                aria-disabled={asking}
              >
                {view.at === "welcome"
                  ? "Join now"
                  : asking
                    ? "Asking…"
                    : HAS_DEVICES
                      ? "Ask to join"
                      : "Ask to join, only to listen"}
              </Button>
            )}
            {view.at === "door" && (
              <p className="text-sm text-(--cal-dim)">
                Somebody from the team lets you in. You need no account.{" "}
                {state.mine
                  ? keptFor(view.card) +
                    " Your messages are deleted after 7 days."
                  : "Your name and messages are deleted after 7 days."}
              </p>
            )}
          </form>
        )}
      </div>
    </main>
  );
}

/** A page with one thing to say, and at most one thing to do. */
export function MessagePage({
  message,
  card,
  asking = false,
  problem,
  onAction,
}: {
  message: Message;
  card: Card | null;
  asking?: boolean;
  problem?: string | null;
  onAction: (action: NonNullable<Message["action"]>) => void;
}) {
  const { icon, title, text, action } = message;
  return (
    <main className="mx-auto grid min-h-dvh max-w-md place-content-center justify-items-center gap-4 p-6 text-center">
      <span className="grid size-16 place-items-center rounded-full bg-(--cal-soft) text-3xl text-(--cal-on-soft)">
        <Icon name={icon} className="" />
      </span>
      {card?.title && (
        <p className="text-sm text-(--cal-dim) [overflow-wrap:anywhere]">
          {card.title}
        </p>
      )}
      <div role="status" className="space-y-2">
        <Heading>{title}</Heading>
        <p className="text-(--cal-dim)">{text}</p>
      </div>
      {problem && <Notice>{problem}</Notice>}
      {action && (
        <Button
          variant="primary"
          className="mt-2 h-12! px-8! text-base!"
          aria-disabled={asking}
          onClick={() => {
            if (!asking) onAction(action);
          }}
        >
          {action === "enter"
            ? "Join again"
            : asking
              ? "Asking…"
              : "Ask to join again"}
        </Button>
      )}
    </main>
  );
}
