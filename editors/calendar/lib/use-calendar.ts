import {
  getDriveName,
  makeDriveSlug,
  usePHNavigation,
  usePHToast,
  useSelectedDriveSafe,
} from "@powerhousedao/reactor-browser";
import { useCallback, useEffect, useMemo, useState } from "react";
import { findById } from "../../../lib/address.js";
import {
  CalendarApi,
  CalendarApiError,
  useGraphqlBase,
  type CalendarFeatures,
  type CalendarMember,
  type CalendarSnapshot,
} from "./api.js";
import { useIdentity, type Identity } from "./identity.js";
import { isPageHidden } from "./page.js";
import { plainError } from "./plain-error.js";
import { dateOf, type Entry } from "./schedule.js";

/** Catches changes that reach the document without the API, such as another tool's. */
const REFRESH_MS = 60_000;
/** The same in a hidden tab, which still reminds people of their events. */
const HIDDEN_REFRESH_MS = 5 * 60_000;
/** Prevents back-to-back visibilitychange + focus events from fetching twice. */
const PASSIVE_COOLDOWN_MS = 2_000;

/**
 * Starts live updates and passive fallback polling for a calendar. A hidden
 * tab polls less often, and visibilitychange and focus bursts count once.
 * Returns the cleanup function.
 */
export function startCalendarSync(
  api: Pick<CalendarApi, "subscribe">,
  refreshNow: () => Promise<void>,
  options: {
    refreshMs?: number;
    hiddenRefreshMs?: number;
    cooldownMs?: number;
    isHidden?: () => boolean;
    now?: () => number;
  } = {},
): () => void {
  const refreshMs = options.refreshMs ?? REFRESH_MS;
  const hiddenRefreshMs = options.hiddenRefreshMs ?? HIDDEN_REFRESH_MS;
  const cooldownMs = options.cooldownMs ?? PASSIVE_COOLDOWN_MS;
  const hidden = options.isHidden ?? isPageHidden;
  const now = options.now ?? Date.now;
  let pending = 0;
  let lastTriggerAt = -Infinity;

  const trigger = (passive: boolean) => {
    if (passive) {
      const least = hidden() ? hiddenRefreshMs : cooldownMs;
      if (pending > 0 || now() - lastTriggerAt < least) return;
    }
    lastTriggerAt = now();
    pending += 1;
    void refreshNow().finally(() => {
      pending -= 1;
    });
  };

  trigger(false);
  const unsubscribe = api.subscribe((change) => {
    if (change.kind !== "ROOM_UPDATED") trigger(false);
  });
  const timer = setInterval(() => trigger(true), refreshMs);
  const onVisible = () => {
    if (!hidden()) trigger(true);
  };
  if (typeof window !== "undefined")
    window.addEventListener("focus", onVisible);
  if (typeof document !== "undefined")
    document.addEventListener("visibilitychange", onVisible);
  return () => {
    unsubscribe();
    clearInterval(timer);
    if (typeof window !== "undefined")
      window.removeEventListener("focus", onVisible);
    if (typeof document !== "undefined")
      document.removeEventListener("visibilitychange", onVisible);
  };
}

export type Calendar = {
  api: CalendarApi | null;
  snapshot: CalendarSnapshot | null;
  features: CalendarFeatures | null;
  /** The reader. Their id is the one the calendar has, when they are a member. */
  identity: Identity;
  /** The reader's membership, or null while they only look at the calendar. */
  me: CalendarMember | null;
  driveName: string;
  status: "loading" | "ready" | "empty" | "error";
  error: string | null;
  /**
   * Runs a change and shows its result. Reports a failure, in a toast unless
   * `onError` takes it, and returns false. `what` completes "We couldn't …".
   */
  run: (
    what: string,
    change: (api: CalendarApi) => Promise<CalendarSnapshot>,
    onError?: (message: string) => void,
  ) => Promise<boolean>;
  reload: () => void;
  notify: (message: string, type?: "success" | "error" | "info") => void;
  /** The link that opens a meeting in this calendar. */
  meetingLink: (roomId: string) => string;
  /** The link that opens this calendar with one date of an event. */
  eventLink: (entry: Entry) => string;
};

export function useCalendar(): Calendar {
  const base = useGraphqlBase();
  const [drive] = useSelectedDriveSafe();
  const driveId = drive?.header.id;
  const identity = useIdentity();
  const toast = usePHToast();
  const navigation = usePHNavigation();
  const [snapshot, setSnapshot] = useState<CalendarSnapshot | null>(null);
  const [features, setFeatures] = useState<CalendarFeatures | null>(null);
  const [status, setStatus] = useState<Calendar["status"]>("loading");
  const [error, setError] = useState<string | null>(null);

  const api = useMemo(
    () =>
      base && driveId && identity.settled
        ? new CalendarApi(base, driveId, identity.id)
        : null,
    [base, driveId, identity.settled, identity.id],
  );

  const load = useCallback(
    async (
      from: CalendarApi,
      isCurrent: () => boolean,
      freshFeatures = false,
    ) => {
      try {
        const [next, offers] = await Promise.all([
          from.get(),
          from.features(freshFeatures),
        ]);
        if (!isCurrent()) return;
        setSnapshot(next);
        setFeatures(offers);
        setStatus("ready");
        setError(null);
      } catch (cause) {
        if (!isCurrent()) return;
        if (
          cause instanceof CalendarApiError &&
          cause.code === "CALENDAR_NOT_FOUND"
        ) {
          setStatus("empty");
          const offers = await from.features().catch(() => null);
          if (isCurrent()) setFeatures(offers);
          return;
        }
        setError(plainError(cause, "load the calendar"));
        // A calendar on screen stays there while the connection comes back.
        setStatus((before) => (before === "ready" ? before : "error"));
      }
    },
    [],
  );

  useEffect(() => {
    if (!api) return;
    let current = true;
    let asked = 0;
    let shown = 0;
    // Answers can overtake each other, and an older one is out of date.
    const refresh = () => {
      asked += 1;
      const request = asked;
      return load(api, () => {
        if (!current || request < shown) return false;
        shown = request;
        return true;
      });
    };
    const stop = startCalendarSync(api, refresh);
    return () => {
      current = false;
      stop();
    };
  }, [api, load]);

  const notify = useCallback<Calendar["notify"]>(
    (message, type = "success") => toast?.(message, { type }),
    [toast],
  );

  const run = useCallback<Calendar["run"]>(
    async (what, change, onError) => {
      if (!api) return false;
      try {
        setSnapshot(await change(api));
        setStatus("ready");
        return true;
      } catch (cause) {
        const message = plainError(cause, what);
        if (onError) onError(message);
        else notify(message, "error");
        return false;
      }
    },
    [api, notify],
  );

  const linkTo = useCallback(
    (asked: Record<string, string>) => {
      const path = drive
        ? navigation.hrefFor?.({ driveSlug: makeDriveSlug(drive) })
        : undefined;
      const url = new URL(path ?? location.pathname, location.origin);
      for (const [name, value] of Object.entries(asked))
        url.searchParams.set(name, value);
      return url.href;
    },
    [drive, navigation],
  );
  const meetingLink = useCallback(
    (roomId: string) => linkTo({ meet: roomId }),
    [linkTo],
  );
  const eventLink = useCallback(
    (entry: Entry) =>
      linkTo({
        event: entry.event.id,
        ...(entry.event.recurrence ? { on: dateOf(entry) } : {}),
      }),
    [linkTo],
  );

  const me = snapshot ? findById(snapshot.members, identity.id) : null;

  return {
    api,
    snapshot,
    features,
    identity: me ? { ...identity, id: me.id } : identity,
    me,
    driveName: drive ? getDriveName(drive) : "Calendar",
    status: base ? status : "error",
    error: base
      ? error
      : "The calendar isn't set up here yet. Ask whoever looks after your workspace.",
    run,
    reload: () => {
      if (!api) return;
      setStatus("loading");
      void load(api, () => true, true);
    },
    notify,
    meetingLink,
    eventLink,
  };
}
