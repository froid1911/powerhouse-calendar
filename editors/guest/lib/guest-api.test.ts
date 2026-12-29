import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GuestApi, NoAnswer } from "./guest-api.js";

const BASE = "/api/@froid1911/powerhouse-calendar/call";
const api = new GuestApi(BASE);
const asked: Array<{ url: string; body: unknown; init: RequestInit }> = [];
let answer: () => Response | Promise<Response>;

beforeEach(() => {
  asked.length = 0;
  answer = () => Response.json({ state: "GONE" });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    asked.push({ url, body: JSON.parse(init.body as string), init });
    return answer();
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it("asks each address for what it takes, and no more", async () => {
  await api.look("a.b", null);
  await api.look("a.b", "ak");
  await api.answer("a.b", "Anna", "YES", null);
  await api.answer("a.b", "Anna", "NO", "ak");
  await api.knock("a.b", "Anna", null, null);
  await api.knock("a.b", "Anna", "k", "ak");
  await api.state("k");
  await api.pass("k");
  await api.leave("k");
  await api.chat("k", "Hello");
  await api.hand("k", true);
  expect(asked.map(({ url, body }) => [url.slice(BASE.length), body])).toEqual([
    ["/look", { link: "a.b" }],
    ["/look", { link: "a.b", key: "ak" }],
    ["/answer", { link: "a.b", name: "Anna", answer: "YES" }],
    ["/answer", { link: "a.b", name: "Anna", answer: "NO", key: "ak" }],
    ["/knock", { link: "a.b", name: "Anna" }],
    ["/knock", { link: "a.b", name: "Anna", key: "k", answerKey: "ak" }],
    ["/state", { key: "k" }],
    ["/pass", { key: "k" }],
    ["/leave", { key: "k" }],
    ["/chat", { key: "k", text: "Hello" }],
    ["/hand", { key: "k", raised: true }],
  ]);
  for (const { init } of asked)
    expect(init).toMatchObject({ method: "POST", credentials: "omit" });
});

it("gives answers and refusals as they are, with how long to wait", async () => {
  answer = () => Response.json({ state: "REMOVED" }, { status: 409 });
  expect(await api.pass("k")).toEqual({ state: "REMOVED" });
  answer = () =>
    Response.json(
      { state: "IN", error: "NOBODY_HERE", message: "…" },
      { status: 409, headers: { "retry-after": "3" } },
    );
  expect(await api.pass("k")).toMatchObject({
    ...{ error: "NOBODY_HERE", retryAfter: 3 },
  });
  answer = () =>
    Response.json({ error: "NAME", message: "…" }, { status: 400 });
  expect(await api.knock("a.b", " ", null, null)).toMatchObject({
    ...{ error: "NAME", retryAfter: null },
  });
  answer = () => Response.json({ url: "wss://x", token: "t" });
  expect(await api.pass("k")).toMatchObject({ url: "wss://x", token: "t" });
});

it("tells silence and trouble from an answer", async () => {
  const troubles: Array<() => Response | Promise<Response>> = [
    () => Promise.reject(new TypeError("Failed to fetch")),
    () => Response.json({ error: "TRY_AGAIN", message: "…" }, { status: 503 }),
    // While the server takes a new version, or a proxy speaks for it.
    () => new Response("Cannot POST", { status: 404 }),
    () => new Response("<h1>Bad gateway</h1>", { status: 200 }),
  ];
  for (const trouble of troubles) {
    answer = trouble;
    await expect(api.state("k")).rejects.toBeInstanceOf(NoAnswer);
  }
  await expect(api.leave("k")).resolves.toBeUndefined();
});

it("says that the page closes even when it is gone at once", () => {
  const beacons: unknown[] = [];
  let takesIt = true;
  vi.stubGlobal("navigator", {
    sendBeacon: (url: string, body: string) => {
      beacons.push([url, JSON.parse(body)]);
      return takesIt;
    },
  });
  api.closing("k");
  expect(beacons).toEqual([[`${BASE}/leave`, { key: "k", closing: true }]]);
  expect(asked).toEqual([]);
  takesIt = false;
  api.closing("k");
  expect(asked[0]).toMatchObject({
    body: { key: "k", closing: true },
    init: { keepalive: true },
  });
});

it("takes no view from a server that says it was asked too often", async () => {
  answer = () =>
    Response.json(
      { error: "TOO_FAST", message: "…" },
      { status: 429, headers: { "retry-after": "10" } },
    );
  await expect(api.state("k")).rejects.toBeInstanceOf(NoAnswer);
  // Whoever writes is told so.
  expect(await api.chat("k", "Hello")).toMatchObject({ error: "TOO_FAST" });
});
