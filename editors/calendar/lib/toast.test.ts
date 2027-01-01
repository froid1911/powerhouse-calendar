/** Short messages: how long they stay, and what stands there at once. */
import { renderToString } from "react-dom/server";
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Toaster } from "../components/Toaster.js";
import { dismissToast, holdToasts, showToast } from "./toast.js";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.runAllTimers();
  vi.useRealTimers();
});

const html = () => renderToString(createElement(Toaster));
const texts = () =>
  [...html().matchAll(/<span>([^<]*)<\/span>/g)].map(([, text]) => text);

it("goes by itself, and sooner when nothing is to be read", () => {
  showToast("Link copied");
  showToast("We couldn't save it", "error");
  expect(texts()).toEqual(["Link copied", "We couldn&#x27;t save it"]);
  vi.advanceTimersByTime(4000);
  expect(html()).toContain('data-leaving="true"');
  vi.advanceTimersByTime(160);
  expect(texts()).toEqual(["We couldn&#x27;t save it"]);
  vi.advanceTimersByTime(4000);
  expect(texts()).toEqual([]);
});

it("says the same only once, and no more than three things", () => {
  for (const text of ["a", "b", "a", "c", "d"]) showToast(text);
  expect(texts()).toEqual(["a", "c", "d"]);
  vi.runAllTimers();
  expect(texts()).toEqual([]);
});

it("waits while somebody points at it", () => {
  showToast("Link copied");
  holdToasts(true);
  vi.advanceTimersByTime(60_000);
  expect(texts()).toEqual(["Link copied"]);
  holdToasts(false);
  vi.advanceTimersByTime(2500 + 160);
  expect(texts()).toEqual([]);
});

it("can be closed, and is read out where nothing else changes", () => {
  const id = showToast("Event created");
  expect(html()).toMatch(/role="status"[^>]*>Event created</);
  dismissToast(id);
  vi.advanceTimersByTime(160);
  expect(texts()).toEqual([]);
});
