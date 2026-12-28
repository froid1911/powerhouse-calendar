import { useEffect, useState } from "react";
import type { CalendarApi, RoomGuest } from "./api.js";
import { ringFor, waitingIn } from "./guests.js";

const NOBODY: RoomGuest[] = [];

/** Who asks to join a call that goes on while the reader is in the calendar. */
export function useWaiting(
  api: Pick<CalendarApi, "getRoom" | "subscribe"> | null,
  /** Null while no call is out of sight. */
  roomId: string | null,
): RoomGuest[] {
  const [waiting, setWaiting] = useState(NOBODY);
  useEffect(() => {
    if (!api || !roomId) return;
    let isCurrent = true;
    let last = 0;
    const load = () => {
      const mine = ++last;
      api.getRoom(roomId).then(
        (room) => {
          if (!isCurrent || mine !== last) return;
          setWaiting(waitingIn(room));
          ringFor(waitingIn(room));
        },
        // The next change asks again.
        () => undefined,
      );
    };
    load();
    const unsubscribe = api.subscribe((change) => {
      if (change.roomId === roomId || change.kind === "RECONNECTED") load();
    });
    return () => {
      isCurrent = false;
      unsubscribe();
      setWaiting(NOBODY);
    };
  }, [api, roomId]);
  return waiting;
}
