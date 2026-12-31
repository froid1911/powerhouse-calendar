import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { can } from "../../../../lib/schedule.js";
import type { CalendarRoom } from "../../lib/api.js";
import { CallCancelled } from "../../lib/connect.js";
import {
  connectCall,
  dismissCallError,
  getCall,
  leaveCall,
  nameCallIds,
  REACTIONS,
  sendReaction,
  setCamera,
  setMicrophone,
  setScreenShare,
  startSound,
  subscribeCall,
  type CallEnd,
} from "../../lib/livekit.js";
import { knockText, ringFor, waitingIn } from "../../lib/guests.js";
import type {
  CallActions,
  MeetingApi,
  MeetingHost,
  RoomInCall,
  TeamActions,
} from "../../lib/meeting-host.js";
import { isPageHidden } from "../../lib/page.js";
import { plainError } from "../../lib/plain-error.js";
import {
  coveredBy,
  FIRST_PAIR_VIEW,
  type PairView,
} from "../../lib/call/call-layout.js";
import { useFullScreen, useOverlay } from "../../lib/call/pair-view.js";
import { useVoiceOptions } from "../../lib/call/voice-options.js";
import { formatTime } from "../../lib/schedule.js";
import { useGuestLink } from "../../lib/use-guest-link.js";
import { useNow } from "../../lib/use-now.js";
import { GuestLink } from "../GuestLink.js";
import { Icon } from "../icons.js";
import { Button, IconButton, Notice, Spinner, useDismiss } from "../ui.js";
import { Lobby, type JoinChoice } from "./Lobby.js";
import { LayoutButton } from "./CallLayout.js";
import { CallSettings } from "./CallSettings.js";
import { CallWarnings } from "./CallWarnings.js";
import { RoundButton } from "./RoundButton.js";
import { SidePanel, type Panel } from "./SidePanel.js";
import { partnerIn, Stage, useSize } from "./Stage.js";
import { WaitingCard } from "./Waiting.js";

export const useCall = () => useSyncExternalStore(subscribeCall, getCall);

const ENDS: Record<CallEnd | "left", string> = {
  left: "You left the meeting",
  ended: "The host ended the meeting",
  removed: "The host removed you from the meeting",
  elsewhere: "You joined this meeting in another window",
  lost: "The connection was lost",
};

const ROOM_REFRESH_MS = 8000;
/** With one of these the server says no, and not that it has trouble. */
const REFUSED = ["NOT_IN_ROOM", "FORBIDDEN", "ROOM_NOT_FOUND"];
const isRefused = (error: unknown) =>
  REFUSED.includes((error as { code?: string } | null)?.code ?? "");
/** As the document of a meeting takes them. */
const LONGEST_MESSAGE = 2000;

/**
 * Decides whether a meeting should stay subscribed to room events (`active`)
 * and whether it needs periodic lobby polling (`poll`). In-call presence comes
 * from LiveKit and the post-call screen needs neither.
 */
export function roomSyncMode(state: {
  inCall: boolean;
  end: CallEnd | "left" | null;
  joining: boolean;
}): { active: boolean; poll: boolean } {
  const active = !state.end || state.joining;
  return { active, poll: active && !state.inCall };
}

/**
 * Polls the room while the lobby is visible, skipping ticks while hidden or
 * while a previous poll is still in flight, and refreshing when the tab
 * returns to the foreground.
 */
export function startLobbyPoll(
  pollNow: () => Promise<void>,
  options: {
    refreshMs?: number;
    isHidden?: () => boolean;
  } = {},
): () => void {
  const refreshMs = options.refreshMs ?? ROOM_REFRESH_MS;
  const hidden = options.isHidden ?? isPageHidden;
  let inFlight = false;
  const pollOnce = () => {
    if (hidden() || inFlight) return;
    inFlight = true;
    void pollNow().finally(() => {
      inFlight = false;
    });
  };
  const timer = setInterval(pollOnce, refreshMs);
  if (typeof document !== "undefined")
    document.addEventListener("visibilitychange", pollOnce);
  return () => {
    clearInterval(timer);
    if (typeof document !== "undefined")
      document.removeEventListener("visibilitychange", pollOnce);
  };
}

/** The room document of a meeting, kept current. */
function useRoom(
  api: MeetingApi | null,
  roomId: string,
  active: boolean,
  poll: boolean,
) {
  const [room, setRoom] = useState<CalendarRoom | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loadRef = useRef<() => Promise<void>>(() => Promise.resolve());

  useEffect(() => {
    if (!api || !active) return;
    let current = true;
    let asked = 0;
    let shown = 0;
    const load = async () => {
      asked += 1;
      const request = asked;
      try {
        const next = await api.getRoom(roomId);
        // Answers can overtake each other, and an older one is out of date.
        if (!current || request < shown) return;
        shown = request;
        setRoom(next);
        setError(null);
      } catch (cause) {
        if (current) setError(plainError(cause, "load the meeting"));
      }
    };
    loadRef.current = load;
    void load();
    const unsubscribe = api.subscribe((change) => {
      if (change.roomId === roomId || change.kind === "RECONNECTED")
        void load();
    });
    return () => {
      current = false;
      unsubscribe();
    };
  }, [api, roomId, active]);

  // Lobby presence only: nobody announces a lost connection before joining
  // LiveKit, so ask for the room while the lobby is visible.
  useEffect(() => {
    if (!api || !active || !poll) return;
    return startLobbyPoll(() => loadRef.current());
  }, [api, roomId, active, poll]);

  const reload = useCallback(() => loadRef.current(), []);
  return { room, setRoom, error, reload };
}

/**
 * Whether somebody can come back after a call that stopped for them. A host who
 * takes a person out of the call leaves them their access. Whoever was taken
 * off the calendar has none, and only the server can tell the two apart.
 */
function useWayBack(
  api: MeetingApi | null,
  roomId: string,
  end: CallEnd | "left" | null,
): boolean {
  const isRemoved = end === "removed";
  const [mayJoin, setMayJoin] = useState(false);
  useEffect(() => {
    if (!api || !isRemoved) return;
    let current = true;
    api.mayJoin(roomId).then(
      (may) => current && setMayJoin(may),
      () => undefined,
    );
    return () => {
      current = false;
      setMayJoin(false);
    };
  }, [api, roomId, isRemoved]);
  return !isRemoved || mayJoin;
}

/** A whole meeting, from the lobby to the goodbye. It fills its parent. */
export function Meeting({
  calendar,
  roomId,
  onClose,
  onMinimize,
}: {
  calendar: MeetingHost;
  roomId: string;
  onClose: () => void;
  /** Goes back to the calendar and stays in the call. */
  onMinimize?: () => void;
}) {
  const { api, identity, me, features, notify, meetingLink } = calendar;
  const call = useCall();
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [left, setLeft] = useState(false);
  const inCall = call.roomId === roomId && call.status !== "idle";
  const end = left ? "left" : call.roomId === roomId ? call.end : null;
  const canComeBack = useWayBack(api, roomId, end);
  const { active, poll } = roomSyncMode({ inCall, end, joining });
  const { room, setRoom, error, reload } = useRoom(api, roomId, active, poll);
  const mayInvite = me !== null && can(me.role, "createEvent", false);
  const guestLink = useGuestLink(
    api,
    inCall && mayInvite ? roomId : null,
    notify,
  );

  useEffect(() => {
    if (room) nameCallIds(room.callIds);
  }, [room]);

  /** Says why it didn't work, or gives null. `what` completes "We couldn't …". */
  const attempt = useCallback(
    async (
      what: string,
      action: (api: MeetingApi) => Promise<CalendarRoom>,
    ): Promise<string | null> => {
      if (!api) return `We couldn't ${what}. Please try again in a moment.`;
      try {
        setRoom(await action(api));
        return null;
      } catch (cause) {
        // What is on the screen may be the reason.
        void reload();
        return plainError(cause, what);
      }
    },
    [api, setRoom, reload],
  );
  const change = async (
    what: string,
    action: (api: MeetingApi) => Promise<CalendarRoom>,
  ): Promise<boolean> => {
    const why = await attempt(what, action);
    if (why) notify(why, "error");
    return !why;
  };

  // Whoever goes away while it still tries doesn't want to end up in the call.
  const trying = useRef<AbortController | null>(null);
  useEffect(() => () => trying.current?.abort(), [roomId]);

  async function join(choice: JoinChoice) {
    if (!api) return;
    setJoining(true);
    setJoinError(null);
    const gone = new AbortController();
    trying.current = gone;
    gone.signal.addEventListener("abort", () => void leaveCall());
    try {
      const previous = getCall();
      if (
        previous.roomId &&
        previous.roomId !== roomId &&
        previous.status !== "idle"
      ) {
        await leaveCall();
        await api.leaveRoom(previous.roomId).catch(() => undefined);
      }
      const joined = await api.joinRoom(
        roomId,
        choice.name || identity.name || "Guest",
      );
      if (gone.signal.aborted) throw new CallCancelled();
      setRoom(joined);
      await connectCall({
        pass: () => api.voicePass(roomId),
        isOver: isRefused,
        ...choice,
        roomId,
        title: joined.title,
        // A closed tab leaves the room too, or its name would stay in the lobby.
        onPageClose: () =>
          void api.leaveRoom(roomId, true).catch(() => undefined),
      });
      setLeft(false);
    } catch (cause) {
      if (!(cause instanceof CallCancelled))
        setJoinError(plainError(cause, "connect you to the call"));
      await api.leaveRoom(roomId).catch(() => undefined);
    }
    trying.current = null;
    setJoining(false);
  }

  async function leave() {
    setLeft(true);
    await leaveCall();
    await change("take your name off this meeting", (from) =>
      from.leaveRoom(roomId),
    );
  }

  async function endForAll() {
    if (!(await change("end the meeting", (from) => from.endRoom(roomId))))
      return;
    setLeft(true);
    await leaveCall();
  }

  if (error && !room) {
    return (
      <Centered>
        <h1 className="text-2xl font-medium">This meeting can't be opened</h1>
        <p className="mt-2 text-(--cal-dim)">{error}</p>
        <Button variant="primary" className="mt-6" onClick={onClose}>
          Go to the calendar
        </Button>
      </Centered>
    );
  }
  if (!room || !features) {
    return (
      <Centered>
        <Spinner label="Opening the meeting…" />
      </Centered>
    );
  }

  if (inCall && call.status !== "connecting") {
    const link = meetingLink(roomId);
    return (
      <InCall
        room={room}
        myId={identity.id}
        isHost={
          room.hostId === identity.id ||
          me?.role === "OWNER" ||
          me?.role === "ADMIN"
        }
        does={{
          sendChat: (text) =>
            attempt("send your message", (from) =>
              from.sendRoomChat(roomId, text),
            ),
          setHand: (raised) =>
            attempt(raised ? "raise your hand" : "lower your hand", (from) =>
              from.setHand(roomId, raised),
            ),
          longest: LONGEST_MESSAGE,
        }}
        team={{
          link,
          copyLink: () =>
            void navigator.clipboard.writeText(link).then(
              () => notify("Link copied"),
              () => notify("The link couldn't be copied", "error"),
            ),
          guestLink,
          answer: (guestId, letIn) =>
            change(letIn ? "let them in" : "refuse them", (from) =>
              from.answerGuest(roomId, guestId, letIn),
            ),
          remove: (id) =>
            void change("remove them from the call", (from) =>
              from.removeFromRoom(roomId, id),
            ),
          lowerHand: (id) =>
            void change("lower their hand", (from) =>
              from.setHand(roomId, false, id),
            ),
          lock: (locked) =>
            void change(
              locked ? "lock the meeting" : "unlock the meeting",
              (from) => from.updateRoom(roomId, { locked }),
            ),
          allowGuests: (allowGuests) =>
            void change(
              allowGuests ? "let guests in" : "switch guests off",
              (from) => from.updateRoom(roomId, { allowGuests }),
            ),
        }}
        onLeave={() => void leave()}
        onEnd={() => void endForAll()}
        onMinimize={onMinimize}
      />
    );
  }

  if (end && !joining) {
    return (
      <Centered>
        <h1 className="text-3xl font-medium">{ENDS[end]}</h1>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          {canComeBack && (
            <Button
              onClick={() => {
                setLeft(false);
                void leaveCall();
              }}
            >
              Join again
            </Button>
          )}
          <Button variant="primary" onClick={onClose}>
            Go to the calendar
          </Button>
        </div>
      </Centered>
    );
  }

  return (
    <div className="flex size-full flex-col overflow-y-auto">
      <div className="flex justify-end p-3">
        <IconButton
          icon="close"
          label="Back to the calendar"
          onClick={onClose}
        />
      </div>
      <Lobby
        room={room}
        myId={identity.id}
        defaultName={me?.name ?? identity.name}
        needsName={!me}
        live={features.live}
        joining={joining}
        waiting={inCall ? call.waiting : null}
        error={joinError}
        onJoin={(choice) => void join(choice)}
      />
    </div>
  );
}

export function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid size-full place-items-center p-6 text-center">
      <div>{children}</div>
    </div>
  );
}

/** Words and small signs over a picture, whatever is on it. */
const ON_PICTURE =
  "max-w-full justify-self-start rounded-full bg-black/60 px-4 py-2 text-white";

/** The call itself. A guest's page shows the same one. */
export function InCall({
  room,
  myId,
  isHost,
  does,
  team = null,
  onLeave,
  onEnd,
  onMinimize,
}: {
  room: RoomInCall;
  myId: string;
  isHost: boolean;
  does: CallActions;
  /** Null for a guest. */
  team?: TeamActions | null;
  onLeave: () => void;
  onEnd?: () => void;
  onMinimize?: () => void;
}) {
  const call = useCall();
  const [settings, showSettings] = useState(false);
  const now = useNow(10_000);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [seen, setSeen] = useState(room.chat.length);
  const [menu, setMenu] = useState<"react" | "leave" | null>(null);
  const [news, setNews] = useState<string | null>(null);
  const [pin, setPin] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  /** A layout that is chosen is to be seen, so it lets go of a pin. */
  const showLayout = () => {
    setPin(null);
    setPage(0);
  };
  // Two who see each other: the picture fills everything, the buttons lie over
  // it. An open panel takes its place beside them, so then they stand below.
  const { layout } = useVoiceOptions();
  const [pairView, setPairView] = useState(FIRST_PAIR_VIEW);
  const partner = partnerIn(call.people, layout);
  const isOver = !!partner && !panel;
  const area = useRef<HTMLDivElement>(null);
  const [footer, footerSize] = useSize<HTMLElement>();
  const over = useOverlay(area, !!partner, menu !== null || settings);
  const fullScreen = useFullScreen(area, !!partner);
  const known = useRef<Map<string, string> | null>(null);
  const handUp = room.raisedHands.includes(myId);
  const unread = panel === "chat" ? 0 : Math.max(0, room.chat.length - seen);
  const canShare = "getDisplayMedia" in (navigator.mediaDevices ?? {});
  // The small browser of a mail program has none: one can only listen there.
  const canTalk = "getUserMedia" in (navigator.mediaDevices ?? {});

  const waiting = team ? waitingIn(room) : [];
  const knocks = knockText(waiting);
  const who = waiting.map(({ id }) => id).join();
  const ring = useEffectEvent(() => ringFor(waiting));
  useEffect(() => ring(), [who]);

  // Says who came and who left.
  useEffect(() => {
    const before = known.current;
    const current = new Map(
      call.people
        .filter((person) => !person.isLocal)
        .map((person) => [person.id, person.name]),
    );
    known.current = current;
    if (!before) return;
    const came = [...current].find(([id]) => !before.has(id));
    const went = [...before].find(([id]) => !current.has(id));
    if (came) setNews(`${came[1]} joined`);
    else if (went) setNews(`${went[1]} left`);
  }, [call.people]);
  useEffect(() => {
    if (!news) return;
    const timer = setTimeout(() => setNews(null), 4000);
    return () => clearTimeout(timer);
  }, [news]);

  // The same shortcuts as in other call apps: Ctrl or Cmd with D and E.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        settings ||
        event.repeat ||
        event.isComposing ||
        event.defaultPrevented ||
        event
          .composedPath()
          .some(
            (el) =>
              el instanceof HTMLElement &&
              (el.isContentEditable ||
                el.matches("input,textarea,select,dialog,[role=textbox]")),
          )
      )
        return;
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey)
        return;
      if (!canTalk) return;
      if (event.key === "d") {
        event.preventDefault();
        void setMicrophone(!getCall().micOn);
      } else if (event.key === "e") {
        event.preventDefault();
        void setCamera(!getCall().cameraOn);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [settings, canTalk]);

  const togglePanel = (next: Panel | null) => {
    // What was said while the chat was open has been read.
    if (panel === "chat") setSeen(room.chat.length);
    setPanel(panel === next ? null : next);
  };
  const status =
    call.status === "reconnecting"
      ? call.moving
        ? (call.waiting ?? "One moment…")
        : "Connection lost. Reconnecting…"
      : (news ?? null);

  return (
    <div
      ref={area}
      {...over.on}
      tabIndex={-1}
      data-focus-home=""
      className={`relative flex size-full flex-col outline-none! ${partner ? "cal-stage" : ""}`}
    >
      {team && (
        <p role="status" className="sr-only">
          {knocks && `${knocks}. The buttons are at the top of the meeting.`}
        </p>
      )}
      {team && panel !== "people" && (
        <WaitingCard
          waiting={waiting}
          onAnswer={team.answer}
          onShow={() => togglePanel("people")}
        />
      )}
      <div
        className={`relative flex min-h-0 flex-1 ${isOver ? "" : "gap-3 p-3 pb-0"}`}
      >
        <div
          className={`relative min-w-0 flex-1 ${partner ? `overflow-hidden bg-black ${isOver ? "" : "rounded-2xl"}` : ""}`}
        >
          <Stage
            people={call.people}
            raisedHands={room.raisedHands}
            pin={pin}
            onPin={setPin}
            page={page}
            onPage={setPage}
            pair={{
              view: pairView,
              onView: (change: Partial<PairView>) =>
                setPairView({ ...pairView, ...change }),
              shown: over.shown,
              // They fill the whole line.
              covered: (stage) =>
                coveredBy(
                  { width: stage.width, height: footerSize.height },
                  {
                    names: over.shown || partner?.micOn === false,
                    buttons: over.shown && isOver,
                  },
                  stage,
                ),
              fullScreen,
            }}
          >
            {status && (
              <p
                role="status"
                className="rounded-full bg-(--cal-raised) px-4 py-2 text-sm shadow-(--cal-shadow)"
              >
                {status}
              </p>
            )}
            {call.soundBlocked && (
              <Button
                variant="primary"
                className="pointer-events-auto"
                onClick={() => void startSound()}
              >
                Turn on sound
              </Button>
            )}
            {canTalk && <CallWarnings call={call} />}
            {call.error && (
              <div className="pointer-events-auto flex items-center rounded-xl bg-(--cal-raised) pl-1 shadow-(--cal-shadow)">
                <Notice>{call.error}</Notice>
                <IconButton
                  icon="close"
                  label="Dismiss"
                  onClick={dismissCallError}
                />
              </div>
            )}
          </Stage>
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute left-6 z-10 ${isOver ? "bottom-32" : "bottom-4"}`}
          >
            {call.reactions.map((reaction, index) => (
              <span
                key={reaction.key}
                className="cal-float absolute bottom-0 flex flex-col items-center gap-1"
                style={{ left: (index % 5) * 56 }}
              >
                <span className="text-4xl">{reaction.emoji}</span>
                <span className="rounded-full bg-black/60 px-2 py-0.5 text-xs whitespace-nowrap text-white">
                  {reaction.name}
                </span>
              </span>
            ))}
          </div>
          {team && call.people.length === 1 && !panel && !call.screenOn && (
            <div className="cal-pop absolute bottom-4 left-4 z-10 max-w-80 rounded-2xl bg-(--cal-surface) p-5 text-sm shadow-(--cal-shadow) max-sm:hidden!">
              <p className="text-base font-medium">You're the only one here</p>
              <p className="mt-1 text-(--cal-dim)">
                Send a link to the people you want to meet.
              </p>
              <Button
                variant="primary"
                icon="copy"
                className="mt-4"
                onClick={team.copyLink}
              >
                Copy team link
              </Button>
              {team.guestLink && room.allowGuests && (
                <div className="mt-3">
                  <GuestLink controls={team.guestLink} me={myId} />
                </div>
              )}
            </div>
          )}
        </div>
        {panel && (
          <SidePanel
            panel={panel}
            room={room}
            people={call.people}
            myId={myId}
            isHost={isHost}
            does={does}
            team={team}
            onClose={() => togglePanel(null)}
          />
        )}
      </div>

      {settings && (
        <CallSettings
          onLayout={showLayout}
          onClose={() => showSettings(false)}
        />
      )}
      <footer
        ref={footer}
        data-over-picture={isOver || undefined}
        className={`grid shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-4 px-5 py-4 max-lg:grid-cols-[auto_auto]! max-lg:justify-center! max-sm:grid-cols-1! max-sm:gap-2! max-sm:px-2! max-sm:py-2! ${
          isOver
            ? `absolute inset-x-0 bottom-0 z-20 transition-opacity duration-200 ${
                // Beside the buttons one still reaches the pictures.
                over.shown
                  ? "pointer-events-none *:pointer-events-auto"
                  : "pointer-events-none opacity-0"
              }`
            : "relative"
        }`}
      >
        <p
          className={`flex min-w-0 items-center gap-3 font-medium max-lg:hidden! ${isOver ? ON_PICTURE : ""}`}
        >
          <span className="shrink-0 tabular-nums">{formatTime(now)}</span>
          <span className="h-4 w-px shrink-0 bg-(--cal-line)" />
          <span className="truncate">{room.title}</span>
          {room.locked && (
            <Icon name="lock" className="text-lg text-(--cal-dim)" />
          )}
        </p>
        <div className="flex items-center gap-2.5 max-sm:gap-1! max-sm:justify-center! max-sm:flex-wrap!">
          {canTalk && (
            <>
              <RoundButton
                icon={call.micOn ? "mic" : "micOff"}
                label={
                  call.micOn
                    ? "Turn off microphone (Ctrl+D)"
                    : "Turn on microphone (Ctrl+D)"
                }
                data-call-mic={call.micOn || undefined}
                off={!call.micOn}
                onClick={() => void setMicrophone(!call.micOn)}
              />
              <RoundButton
                icon={call.cameraOn ? "video" : "videoOff"}
                label={
                  call.cameraOn
                    ? "Turn off camera (Ctrl+E)"
                    : "Turn on camera (Ctrl+E)"
                }
                off={!call.cameraOn}
                onClick={() => void setCamera(!call.cameraOn)}
              />
            </>
          )}
          {canShare && (
            <RoundButton
              icon="screen"
              label={
                call.screenOn ? "Stop sharing your screen" : "Share your screen"
              }
              on={call.screenOn}
              onClick={() => void setScreenShare(!call.screenOn)}
            />
          )}
          <div className="relative">
            <RoundButton
              icon="smile"
              label="Send a reaction"
              on={menu === "react"}
              aria-expanded={menu === "react"}
              onClick={() => setMenu(menu === "react" ? null : "react")}
            />
            {menu === "react" && (
              <Popup
                onClose={() => setMenu(null)}
                className="flex rounded-full p-1.5"
              >
                {REACTIONS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => void sendReaction(emoji)}
                    className="grid size-11 place-items-center rounded-full text-2xl transition hover:scale-115 hover:bg-(--cal-hover)"
                  >
                    {emoji}
                  </button>
                ))}
              </Popup>
            )}
          </div>
          <RoundButton
            icon="hand"
            label={handUp ? "Lower your hand" : "Raise your hand"}
            on={handUp}
            onClick={() =>
              void does.setHand(!handUp).then((why) => why && setNews(why))
            }
          />
          <div className="relative">
            <button
              type="button"
              aria-label="Leave the call"
              title="Leave the call"
              aria-expanded={isHost ? menu === "leave" : undefined}
              onClick={() =>
                isHost && call.people.length > 1
                  ? setMenu(menu === "leave" ? null : "leave")
                  : onLeave()
              }
              className="grid h-12 w-18 place-items-center rounded-full bg-[#d6382d] text-3xl text-white transition hover:bg-[#e54a3f] max-sm:w-14!"
            >
              <Icon name="hangUp" className="" />
            </button>
            {menu === "leave" && (
              <Popup
                onClose={() => setMenu(null)}
                className="w-60 rounded-2xl p-1.5 text-sm"
              >
                <button
                  type="button"
                  onClick={onLeave}
                  className="w-full rounded-xl px-4 py-3 text-left hover:bg-(--cal-hover)"
                >
                  Leave the call
                </button>
                <button
                  type="button"
                  onClick={onEnd}
                  className="w-full rounded-xl px-4 py-3 text-left text-(--cal-danger) hover:bg-(--cal-hover)"
                >
                  End the call for everyone
                </button>
              </Popup>
            )}
          </div>
        </div>
        <div
          className={`flex items-center justify-end gap-1 max-sm:justify-center! [&_button]:min-h-11 [&_button]:min-w-11 ${isOver ? `${ON_PICTURE} justify-self-end px-1! py-0! max-sm:justify-self-center! *:text-white` : ""}`}
        >
          <LayoutButton onChoose={showLayout} />
          <IconButton
            icon="gear"
            label="Call settings"
            onClick={() => showSettings(true)}
          />
          {onMinimize && (
            <IconButton
              icon="minimize"
              label="Show the calendar"
              onClick={onMinimize}
              className="max-sm:hidden!"
            />
          )}
          {team && (
            <IconButton
              icon="info"
              label="Meeting details"
              aria-pressed={panel === "info"}
              onClick={() => togglePanel("info")}
              className="aria-pressed:text-(--cal-accent)"
            />
          )}
          <span className="relative">
            <IconButton
              icon="people"
              label="People"
              aria-pressed={panel === "people"}
              onClick={() => togglePanel("people")}
              className="aria-pressed:text-(--cal-accent)"
            />
            <Count value={call.people.length} />
          </span>
          <span className="relative">
            <IconButton
              icon="chat"
              label={unread ? `Messages, ${unread} new` : "Messages"}
              aria-pressed={panel === "chat"}
              onClick={() => togglePanel("chat")}
              className="aria-pressed:text-(--cal-accent)"
            />
            {unread > 0 && <Count value={unread} strong />}
          </span>
        </div>
      </footer>
    </div>
  );
}

function Count({ value, strong = false }: { value: number; strong?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`pointer-events-none absolute -top-0.5 -right-0.5 grid h-4.5 min-w-4.5 place-items-center rounded-full px-1 text-[11px] font-semibold ${strong ? "bg-(--cal-accent) text-(--cal-on-accent)" : "bg-(--cal-hover)"}`}
    >
      {value}
    </span>
  );
}

function Popup({
  children,
  className = "",
  onClose,
}: {
  children: React.ReactNode;
  className?: string;
  onClose: () => void;
}) {
  const ref = useDismiss<HTMLDivElement>(onClose);
  return (
    <div
      ref={ref}
      className={`cal-pop absolute bottom-15 left-1/2 z-30 -translate-x-1/2 bg-(--cal-raised) shadow-(--cal-shadow) ${className}`}
    >
      {children}
    </div>
  );
}
