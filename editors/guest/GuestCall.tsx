/** The call itself: the members' own, without what only they can do. */
import { useEffect, useState } from "react";
import { MOST_LETTERS } from "../../lib/call-guests.js";
import {
  Centered,
  InCall,
  useCall,
} from "../calendar/components/meeting/Meeting.js";
import { Button, Notice, Spinner } from "../calendar/components/ui.js";
import { CallCancelled } from "../calendar/lib/connect.js";
import { connectCall, leaveCall, type Pass } from "../calendar/lib/livekit.js";
import { plainError } from "../calendar/lib/plain-error.js";
import type { After } from "./lib/clock.js";
import { NoAnswer, type Card, type GuestRoom } from "./lib/guest-api.js";
import type { Devices, Keep } from "./lib/keep.js";
import { VisitOver, type Visit } from "./lib/visit.js";

/** A guest's page has one meeting, and doesn't learn what the server calls it. */
const ROOM = "guest";
/** A Switchboard that restarts is back in less. */
const SILENCES = 15;
const LONGEST_PAUSE_S = 10;

/** Waits for somebody of the team: a guest is never alone in a call. */
async function passFor(
  visit: Visit,
  after: After,
  isGone: () => boolean,
  setAlone: (isAlone: boolean) => void,
): Promise<Pass> {
  for (let silences = 0; ;) {
    const given = await visit.pass().catch((error: unknown) => {
      if (error instanceof NoAnswer && ++silences < SILENCES) return null;
      throw error;
    });
    if (isGone()) throw new CallCancelled();
    if (given && "url" in given) {
      setAlone(false);
      return given;
    }
    if (given) setAlone(given.error === "NOBODY_HERE");
    const seconds = Math.min(given?.retryAfter ?? 3, LONGEST_PAUSE_S);
    await new Promise<void>((done) => after(seconds * 1000, done));
    if (isGone()) throw new CallCancelled();
  }
}

export function GuestCall({
  visit,
  keep,
  after,
  card,
  room,
  devices,
  onDevices,
}: {
  visit: Visit;
  keep: Keep;
  after: After;
  card: Card;
  room: GuestRoom | null;
  devices: Devices;
  /** They switched one in the call. */
  onDevices: (devices: Devices) => void;
}) {
  const call = useCall();
  const [tries, setTries] = useState(1);
  const [problem, setProblem] = useState<string | null>(null);
  const [isAlone, setAlone] = useState(false);
  const [first] = useState({ devices, title: card.title });

  useEffect(() => {
    let isGone = false;
    keep.setCall(first.devices);
    connectCall({
      ...first.devices,
      roomId: ROOM,
      title: first.title,
      isGuest: true,
      pass: () => passFor(visit, after, () => isGone, setAlone),
      // The page itself says so, also while they wait.
      onPageClose: () => undefined,
      onNews: visit.news,
      isOver: (error) => error instanceof VisitOver,
    }).catch((error: unknown) => {
      const isOver =
        error instanceof CallCancelled || error instanceof VisitOver;
      if (!isGone && !isOver)
        setProblem(plainError(error, "connect you to the call"));
    });
    return () => {
      isGone = true;
      void leaveCall();
    };
  }, [tries, visit, keep, after, first]);

  const { end, status, micOn, cameraOn } = call;
  useEffect(() => {
    if (end) void visit.ended(end);
  }, [end, visit]);
  // Whoever comes back is as they were: nobody is heard who had muted.
  useEffect(() => {
    if (status !== "connected") return;
    keep.setCall({ micOn, cameraOn });
    onDevices({ micOn, cameraOn });
  }, [status, micOn, cameraOn, keep, onDevices]);

  // Nobody could tell them anything while they weren't connected.
  useEffect(() => {
    if (status === "connected") visit.news();
  }, [status, visit]);

  if (status === "connected" || status === "reconnecting")
    return (
      <InCall
        room={{
          id: ROOM,
          title: card.title,
          hostId: null,
          locked: room?.locked ?? false,
          allowGuests: true,
          raisedHands: room?.raisedHands ?? [],
          chat: (room?.chat ?? []).map(({ callId, name, ...line }) => ({
            ...line,
            authorId: callId,
            authorName: name,
          })),
          guests: [],
        }}
        myId={room?.you.callId ?? ""}
        isHost={false}
        does={{
          sendChat: visit.say,
          setHand: visit.raiseHand,
          longest: MOST_LETTERS,
        }}
        onLeave={() => visit.leave()}
      />
    );

  return (
    <Centered>
      <div className="flex max-w-sm flex-col items-center gap-5">
        <h1 className="text-2xl font-medium [overflow-wrap:anywhere]">
          {problem ? "You couldn't join" : card.title}
        </h1>
        {problem ? (
          <Notice>{problem}</Notice>
        ) : (
          <Spinner
            label={
              isAlone
                ? "You're let in. Waiting for somebody from the team…"
                : (call.waiting ?? "You're let in. Opening the call…")
            }
          />
        )}
        <div className="flex flex-wrap justify-center gap-3">
          {problem && (
            <Button
              variant="primary"
              className="h-11!"
              onClick={() => {
                setProblem(null);
                setTries(tries + 1);
              }}
            >
              Try again
            </Button>
          )}
          <Button className="h-11!" onClick={() => visit.leave()}>
            Leave
          </Button>
        </div>
      </div>
    </Centered>
  );
}
