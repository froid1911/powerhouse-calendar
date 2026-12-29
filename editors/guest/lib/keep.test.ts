import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { keepFor } from "./keep.js";

const DAY = 24 * 60 * 60_000;
const NAME = "calendar:guest:name";
let kept: Map<string, string>;
const store = () => ({
  getItem: (name: string) => kept.get(name) ?? null,
  setItem: (name: string, value: string) => void kept.set(name, value),
  removeItem: (name: string) => void kept.delete(name),
});

beforeEach(() => {
  vi.useFakeTimers();
  kept = new Map();
});
afterEach(() => {
  vi.useRealTimers();
});

it("forgets the name 7 days after it was last used", () => {
  const keep = keepFor("a.b", store(), null);
  expect(keep.name()).toBe("");
  keep.setName("Anna");
  vi.advanceTimersByTime(6 * DAY);
  expect(keep.name()).toBe("Anna");
  keep.setName("Anna");
  vi.advanceTimersByTime(6 * DAY);
  expect(keepFor("c.d", store(), null).name()).toBe("Anna");
  vi.advanceTimersByTime(DAY);
  expect(keep.name()).toBe("");
  expect(kept.has(NAME)).toBe(false);
});

it.each(["Anna", "7", "{}", "null"])(
  "deletes a name that nobody knows the age of: %s",
  (old) => {
    kept.set(NAME, old);
    expect(keepFor("a.b", store(), null).name()).toBe("");
    expect(kept.has(NAME)).toBe(false);
  },
);

it("works without storage", () => {
  const keep = keepFor("a.b", null, null);
  keep.setName("Anna");
  expect(keep.name()).toBe("");
});
