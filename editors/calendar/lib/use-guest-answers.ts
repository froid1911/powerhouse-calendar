/** What people with the guest link said to an event, as it is right now. */
import { useCallback, useEffect, useRef, useState } from "react";
import type { CalendarApi, GuestAnswer } from "./api.js";
import { plainError } from "./plain-error.js";

export type GuestAnswersApi = Pick<
  CalendarApi,
  "guestAnswers" | "removeGuestAnswer" | "subscribe"
>;

const NONE: GuestAnswer[] = [];

/** Shows the answers now and after each change, until it is stopped. */
export function followAnswers(
  api: GuestAnswersApi,
  roomId: string,
  show: (answers: GuestAnswer[]) => void,
) {
  let isOver = false;
  /** What was asked for before something else is out of date. */
  let last = 0;
  const ask = async (question: Promise<GuestAnswer[]>) => {
    const mine = ++last;
    const answers = await question;
    if (!isOver && mine === last) show(answers);
  };
  const load = () => {
    // The next change asks again.
    ask(api.guestAnswers(roomId)).catch(() => undefined);
  };
  load();
  const unsubscribe = api.subscribe((change) => {
    // Without a room it is the calendar, where the event may have been moved.
    if (!change.roomId || change.roomId === roomId) load();
  });
  return {
    remove: (id: string) => ask(api.removeGuestAnswer(roomId, id)),
    stop: () => {
      isOver = true;
      unsubscribe();
    },
  };
}

/** The room is null for an event without a call of its own. */
export function useGuestAnswers(
  api: GuestAnswersApi | null,
  roomId: string | null,
  notify: (message: string, type?: "success" | "error") => void,
) {
  const [answers, setAnswers] = useState(NONE);
  const following = useRef<ReturnType<typeof followAnswers>>(null);
  useEffect(() => {
    if (!api || !roomId) return;
    const now = followAnswers(api, roomId, setAnswers);
    following.current = now;
    return () => {
      now.stop();
      following.current = null;
      setAnswers(NONE);
    };
  }, [api, roomId]);

  const remove = useCallback(
    async ({ id, name }: GuestAnswer) => {
      try {
        await following.current?.remove(id);
        notify("Removed the answer of " + name);
      } catch (cause) {
        notify(plainError(cause, `remove the answer of ${name}`), "error");
      }
    },
    [notify],
  );
  return { answers, remove };
}
