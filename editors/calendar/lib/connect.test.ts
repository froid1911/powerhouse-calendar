import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CallCancelled, connectProblem, keepTrying, TRIES } from "./connect.js";

const failure = (reasonName: string, message = "x") =>
  Object.assign(new Error(message), { name: "ConnectionError", reasonName });
const gone = () => failure("ServerUnreachable", "Failed to fetch");

describe("joining a call", () => {
  const warn = vi.spyOn(console, "warn");
  beforeEach(() => void warn.mockImplementation(() => undefined));
  afterEach(() => void warn.mockReset());

  function setup(answers: Array<Error | "call">) {
    const pauses: number[] = [];
    const passes: number[] = [];
    const opens: number[] = [];
    const gone = new AbortController();
    const waiting = vi.fn();
    const run = () =>
      keepTrying(
        () => Promise.resolve(passes.push(passes.length)),
        (_pass, open) => {
          opens.push(open);
          const answer = answers.shift()!;
          return answer === "call"
            ? Promise.resolve(answer)
            : Promise.reject(answer);
        },
        {
          left: gone.signal,
          waiting,
          wait: (ms) => Promise.resolve(void pauses.push(ms)),
        },
      );
    return { run, pauses, passes, opens, waiting, leave: () => gone.abort() };
  }

  it("gets in although the video server was restarting, each time with a fresh pass", async () => {
    const { run, pauses, passes, waiting } = setup([gone(), gone(), "call"]);
    await expect(run()).resolves.toBe("call");
    expect(pauses).toEqual(TRIES.slice(0, 2).map(({ pause }) => pause));
    expect(passes).toHaveLength(3);
    expect(waiting).toHaveBeenCalledTimes(2);
  });

  it("gives up in the end, and says only what it means for the reader", async () => {
    const { run, passes } = setup([...TRIES.map(gone), "call"]);
    await expect(run()).rejects.toThrow(
      /^We couldn't connect you to the call\. Try again in a minute\.$/,
    );
    expect(String(warn.mock.lastCall?.[0])).toContain("ServerUnreachable");
    expect(passes).toHaveLength(TRIES.length);
  });

  it("goes on at once when only the way for sound and picture stayed closed", async () => {
    const closed = failure(
      "InternalError",
      "could not establish pc connection",
    );
    const { run, pauses, opens, waiting } = setup([closed, closed, "call"]);
    await expect(run()).resolves.toBe("call");
    expect(pauses).toEqual([]);
    expect(opens).toEqual(TRIES.slice(0, 3).map(({ open }) => open));
    expect(waiting).toHaveBeenLastCalledWith(
      "Sound and video don't get through yet. Trying again…",
    );
  });

  it("doesn't ask again where it was refused", async () => {
    const { run, passes, waiting } = setup([failure("NotAllowed"), "call"]);
    await expect(run()).rejects.toThrow("couldn't let you into the call");
    expect(passes).toHaveLength(1);
    expect(waiting).not.toHaveBeenCalled();
  });

  it("stops when the reader leaves meanwhile", async () => {
    const { run, passes, waiting, leave } = setup([gone(), "call"]);
    waiting.mockImplementation(leave);
    await expect(run()).rejects.toBeInstanceOf(CallCancelled);
    expect(passes).toHaveLength(1);
  });

  it("doesn't make somebody who leaves wait for the next try", async () => {
    const gone = new AbortController();
    const started = Date.now();
    const run = keepTrying(
      () => Promise.resolve(1),
      () => Promise.reject(failure("ServerUnreachable")),
      { left: gone.signal, waiting: () => setTimeout(() => gone.abort(), 20) },
    );
    await expect(run).rejects.toBeInstanceOf(CallCancelled);
    expect(Date.now() - started).toBeLessThan(TRIES[0].pause / 2);
  });

  it("passes on what Switchboard says when it gives no pass", async () => {
    const run = keepTrying(
      () => Promise.reject(new Error("Join the meeting first.")),
      () => Promise.resolve("call"),
      { left: new AbortController().signal, waiting: () => undefined },
    );
    await expect(run).rejects.toThrow("Join the meeting first.");
  });

  it("never writes a pass into the console", async () => {
    const url = "wss://x/rtc?access_token=ey.secret.sig&v=1";
    await setup([failure("WebSocket", `failed: ${url}`), "call"]).run();
    expect(warn).toHaveBeenCalledOnce();
    expect(String(warn.mock.calls[0][0])).toContain("access_token=…&v=1");
  });
});

it("tells a closed way from a silent server and a missing connection", () => {
  const closed = failure("InternalError", "could not establish pc connection");
  expect(connectProblem(closed).text).toContain("VPN");
  expect(connectProblem(gone()).text).toContain("in a minute");
  expect(connectProblem(gone(), false).text).toContain("You're offline");
  const ended = Object.assign(failure("NotAllowed"), { status: 404 });
  expect(connectProblem(ended).text).toContain("may have ended");
});
