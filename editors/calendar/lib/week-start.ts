/** The day a week starts on, which each person chooses in the settings. */
import { useSyncExternalStore } from "react";

const KEY = "calendar:week-start";
const MONDAY = 1;

export const WEEK_STARTS = [
  { value: 1, label: "Monday" },
  { value: 0, label: "Sunday" },
  { value: 6, label: "Saturday" },
];

function stored(): number {
  try {
    const value = localStorage.getItem(KEY);
    const found = WEEK_STARTS.find((day) => String(day.value) === value);
    return found?.value ?? MONDAY;
  } catch {
    // Storage is blocked, or this isn't a browser.
    return MONDAY;
  }
}

let first: number | null = null;
const listeners = new Set<() => void>();

export const weekStart = (): number => (first ??= stored());

export function setWeekStart(day: number): void {
  first = day;
  try {
    localStorage.setItem(KEY, String(day));
  } catch {
    // Storage is blocked; the choice lasts until the page closes.
  }
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const useWeekStart = (): number =>
  useSyncExternalStore(subscribe, weekStart, weekStart);
