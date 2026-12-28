import { afterEach, expect, it, vi } from "vitest";
import { clock } from "./clock.js";

/** Runs the worker's few lines here, with a door for its messages. */
class StandIn {
  static last: StandIn;
  onmessage: ((event: { data: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  readonly told: Array<{ id: number; ms: number | null }> = [];
  constructor() {
    StandIn.last = this;
  }
  postMessage(message: { id: number; ms: number | null }) {
    this.told.push(message);
  }
}
const page = () => {
  vi.stubGlobal("Worker", StandIn);
  vi.stubGlobal("URL", { createObjectURL: () => "blob:x" });
  return clock();
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("runs what the worker says is due, once", () => {
  const after = page();
  const run = vi.fn();
  after(3000, run);
  expect(StandIn.last.told).toEqual([{ id: 1, ms: 3000 }]);
  StandIn.last.onmessage?.({ data: 1 });
  StandIn.last.onmessage?.({ data: 1 });
  expect(run).toHaveBeenCalledTimes(1);
});

it("doesn't run what was called off", () => {
  const after = page();
  const run = vi.fn();
  after(3000, run)();
  expect(StandIn.last.told.at(-1)).toEqual({ id: 1, ms: null });
  StandIn.last.onmessage?.({ data: 1 });
  expect(run).not.toHaveBeenCalled();
});

it("does with the page's own timers where no worker starts", () => {
  vi.useFakeTimers();
  const run = vi.fn();
  vi.stubGlobal("Worker", undefined);
  clock()(3000, run);
  vi.advanceTimersByTime(3000);
  expect(run).toHaveBeenCalledTimes(1);

  // A policy refuses it only after it was made.
  const after = page();
  after(3000, run);
  StandIn.last.onerror?.();
  expect(run).toHaveBeenCalledTimes(2);
  after(3000, run);
  vi.advanceTimersByTime(3000);
  expect(run).toHaveBeenCalledTimes(3);
});
