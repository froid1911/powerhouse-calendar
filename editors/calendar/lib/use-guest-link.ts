import { useCallback, useRef, useState } from "react";
import type { CalendarApi, GuestLink } from "./api.js";
import { copyText } from "./copy.js";
import { plainError } from "./plain-error.js";

export type GuestLinkApi = Pick<
  CalendarApi,
  "guestLink" | "makeGuestLink" | "stopGuestLink"
>;

export type GuestLinkControls = {
  /** The one that works now, as far as this page has heard. */
  link: GuestLink | null;
  /** Asks for it again. */
  load: () => void;
  /** Makes one if there is none. */
  copy: () => Promise<void>;
  stop: () => Promise<boolean>;
};

/** A meeting's guest link. `roomId` is null for whoever may not have one. */
export function useGuestLink(
  api: GuestLinkApi | null,
  roomId: string | null,
  notify: (message: string, type?: "success" | "error") => void,
): GuestLinkControls | null {
  const [link, setLink] = useState<GuestLink | null>(null);

  /** What was asked for before the reader made or stopped one is out of date. */
  const turn = useRef(0);

  const load = useCallback(() => {
    if (!api || !roomId) return;
    const mine = ++turn.current;
    // Without an answer there is still the button, which says what is wrong.
    api.guestLink(roomId).then(
      (found) => {
        if (mine === turn.current) setLink(found);
      },
      () => undefined,
    );
  }, [api, roomId]);

  const copy = useCallback(async () => {
    if (!api || !roomId) return;
    turn.current += 1;
    // Asked each time: somebody else may have stopped the one shown here.
    const made = api.makeGuestLink(roomId);
    try {
      await copyText(made.then(({ url }) => url));
      setLink(await made);
      notify("Guest link copied");
    } catch {
      const why = await made.then(
        (found) => {
          setLink(found);
          return "The link couldn't be copied";
        },
        (cause: unknown) => plainError(cause, "make the guest link"),
      );
      notify(why, "error");
    }
  }, [api, roomId, notify]);

  const stop = useCallback(async () => {
    if (!api || !roomId) return false;
    try {
      turn.current += 1;
      await api.stopGuestLink(roomId);
      setLink(null);
      notify("The guest link is stopped");
      return true;
    } catch (cause) {
      notify(plainError(cause, "stop the guest link"), "error");
      return false;
    }
  }, [api, roomId, notify]);

  return api && roomId ? { link, load, copy, stop } : null;
}
