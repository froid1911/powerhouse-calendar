import { afterEach, describe, expect, it, vi } from "vitest";
import { roomSyncMode, startLobbyPoll } from "../components/meeting/Meeting.js";
import { CalendarApi, type CalendarChange } from "./api.js";
import { startCalendarSync } from "./use-calendar.js";

function installFakeDom(initiallyHidden = false) {
  let hidden = initiallyHidden;
  const docListeners = new Map<string, Set<() => void>>();
  const winListeners = new Map<string, Set<() => void>>();
  const add = (
    map: Map<string, Set<() => void>>,
    type: string,
    fn: () => void,
  ) => {
    const set = map.get(type) ?? new Set();
    set.add(fn);
    map.set(type, set);
  };
  const remove = (
    map: Map<string, Set<() => void>>,
    type: string,
    fn: () => void,
  ) => {
    map.get(type)?.delete(fn);
  };
  vi.stubGlobal("document", {
    get hidden() {
      return hidden;
    },
    addEventListener: (type: string, fn: () => void) =>
      add(docListeners, type, fn),
    removeEventListener: (type: string, fn: () => void) =>
      remove(docListeners, type, fn),
  });
  vi.stubGlobal("window", {
    addEventListener: (type: string, fn: () => void) =>
      add(winListeners, type, fn),
    removeEventListener: (type: string, fn: () => void) =>
      remove(winListeners, type, fn),
  });
  return {
    setHidden(next: boolean) {
      hidden = next;
      for (const fn of [...(docListeners.get("visibilitychange") ?? [])]) fn();
    },
    focus() {
      for (const fn of [...(winListeners.get("focus") ?? [])]) fn();
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("CalendarApi caching and SSE multiplexing", () => {
  it("fetches calendarFeatures once and reuses the cached promise until forced or failed", async () => {
    let calls = 0;
    let fail = false;
    vi.stubGlobal("fetch", async () => {
      calls += 1;
      if (fail) throw new TypeError("network down");
      return Response.json({
        data: { calendarFeatures: { live: true, checksIdentity: true } },
      });
    });

    const api = new CalendarApi("https://sb.test/graphql", "drive-1", "actor");
    const results = await Promise.all([
      api.features(),
      api.features(),
      api.features(),
    ]);
    expect(calls).toBe(1);
    expect(results).toEqual([
      { live: true, checksIdentity: true },
      { live: true, checksIdentity: true },
      { live: true, checksIdentity: true },
    ]);
    await api.features();
    expect(calls).toBe(1);

    // Explicit fresh=true re-fetches; a failure clears the cache so the next call retries.
    fail = true;
    await expect(api.features(true)).rejects.toThrow("can't be reached");
    expect(calls).toBe(2);
    fail = false;
    expect(await api.features()).toEqual({ live: true, checksIdentity: true });
    expect(calls).toBe(3);
  });

  it("shares one SSE stream across multiple subscribers and closes when the last leaves", async () => {
    let streamOpens = 0;
    let aborted = 0;
    let enqueueChunk: ((chunk: string) => void) | undefined;
    vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
      streamOpens += 1;
      init?.signal?.addEventListener("abort", () => {
        aborted += 1;
      });
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          enqueueChunk = (chunk) =>
            controller.enqueue(new TextEncoder().encode(chunk));
        },
      });
      return new Response(body, { status: 200 });
    });

    const api = new CalendarApi("https://sb.test/graphql", "drive-1", "actor");
    const first: CalendarChange[] = [];
    const second: CalendarChange[] = [];
    const unsub1 = api.subscribe((change) => first.push(change));
    const unsub2 = api.subscribe((change) => second.push(change));

    await vi.waitFor(() => expect(enqueueChunk).toBeDefined());
    expect(streamOpens).toBe(1);

    enqueueChunk?.(
      `data: ${JSON.stringify({ data: { calendarEvents: { kind: "ROOM_UPDATED", roomId: "room-1" } } })}\n\n`,
    );
    await vi.waitFor(() => expect(second).toHaveLength(1));
    expect(first).toEqual([{ kind: "ROOM_UPDATED", roomId: "room-1" }]);
    expect(second).toEqual([{ kind: "ROOM_UPDATED", roomId: "room-1" }]);

    // Leaving one subscriber keeps the shared stream open.
    unsub1();
    expect(aborted).toBe(0);

    // Leaving the last subscriber aborts the stream.
    unsub2();
    expect(aborted).toBe(1);
  });

  it("backs off SSE reconnects, and a hidden tab goes on trying", async () => {
    vi.useFakeTimers();
    const dom = installFakeDom(false);
    let attempts = 0;
    vi.stubGlobal("fetch", async () => {
      attempts += 1;
      throw new TypeError("offline");
    });

    const api = new CalendarApi("https://sb.test/graphql", "drive-1", "actor");
    const stop = api.subscribe(() => undefined);

    // First attempt immediately.
    await vi.advanceTimersByTimeAsync(0);
    expect(attempts).toBe(1);

    // 1.5s backoff for attempt 2, then 3s backoff for attempt 3 (not 1.5s).
    await vi.advanceTimersByTimeAsync(1_500);
    expect(attempts).toBe(2);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(attempts).toBe(2);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(attempts).toBe(3);

    // Hidden, it goes on every 30 seconds at most: 5 minutes are 11 tries.
    dom.setHidden(true);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    const whileHidden = attempts - 3;
    expect(whileHidden).toBeGreaterThanOrEqual(9);
    expect(whileHidden).toBeLessThanOrEqual(12);

    // Returning to the tab triggers a reconnect immediately.
    const before = attempts;
    dom.setHidden(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(attempts).toBe(before + 1);
    stop();
  });

  it("listens in a tab opened in the background, for its reminders", async () => {
    vi.useFakeTimers();
    installFakeDom(true);
    let opened = 0;
    vi.stubGlobal("fetch", async () => {
      opened += 1;
      return new Response(new ReadableStream<Uint8Array>(), { status: 200 });
    });
    const api = new CalendarApi("https://sb.test/graphql", "drive-1", "actor");
    const stop = api.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(opened).toBe(1);
    stop();
  });
});

describe("startCalendarSync and lobby polling", () => {
  it("polls less while hidden and coalesces visibilitychange + focus", async () => {
    vi.useFakeTimers();
    const dom = installFakeDom(false);
    let onEvent: ((change: CalendarChange) => void) | undefined;
    let refreshes = 0;

    const stop = startCalendarSync(
      {
        subscribe(cb) {
          onEvent = cb;
          return () => undefined;
        },
      },
      async () => {
        refreshes += 1;
      },
    );

    // Initial mount refreshes once.
    await vi.advanceTimersByTimeAsync(0);
    expect(refreshes).toBe(1);

    // Hidden for 5 minutes: 1 background poll (was 5 before). Changes made
    // without the API have no event, and a reminder may depend on them.
    dom.setHidden(true);
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    expect(refreshes).toBe(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(refreshes).toBe(2);

    // Switching back fires visibilitychange + focus back-to-back: only 1 refresh.
    await vi.advanceTimersByTimeAsync(10_000);
    dom.setHidden(false);
    dom.focus();
    await vi.advanceTimersByTimeAsync(0);
    expect(refreshes).toBe(3);

    // SSE event refreshes immediately even within the passive cooldown; ROOM_UPDATED is ignored.
    onEvent?.({ kind: "ROOM_UPDATED", roomId: "room-1" });
    await vi.advanceTimersByTimeAsync(0);
    expect(refreshes).toBe(3);

    onEvent?.({ kind: "EVENT_CREATED", roomId: null });
    await vi.advanceTimersByTimeAsync(0);
    expect(refreshes).toBe(4);

    // While visible, 60s interval still ticks.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(refreshes).toBe(5);
    stop();
  });

  it("polls meeting rooms only in a visible lobby, never in-call or after leaving", async () => {
    expect(roomSyncMode({ inCall: false, end: null, joining: false })).toEqual({
      active: true,
      poll: true,
    });
    expect(roomSyncMode({ inCall: true, end: null, joining: false })).toEqual({
      active: true,
      poll: false,
    });
    expect(
      roomSyncMode({ inCall: false, end: "left", joining: false }),
    ).toEqual({
      active: false,
      poll: false,
    });
    expect(
      roomSyncMode({ inCall: false, end: "ended", joining: false }),
    ).toEqual({
      active: false,
      poll: false,
    });

    vi.useFakeTimers();
    const dom = installFakeDom(false);
    let polls = 0;
    const stop = startLobbyPoll(async () => {
      polls += 1;
    });

    await vi.advanceTimersByTimeAsync(16_000);
    expect(polls).toBe(2);

    // Hidden for 1 minute: 0 lobby polls (was 7-8 before).
    dom.setHidden(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(polls).toBe(2);

    // Returning visible refreshes once right away.
    dom.setHidden(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(polls).toBe(3);
    stop();
  });
});
