/**
 * Whether the calendar is on a phone, held upright or on its side. A mouse in
 * a narrow window keeps the computer's view, down to where Connect changes
 * too. calendar.css has the same condition.
 */
import { useSyncExternalStore } from "react";

export const PHONE_QUERY =
  "(max-width: 639px), (pointer: coarse) and (max-width: 767px), (pointer: coarse) and (max-height: 480px)";

const query = () =>
  typeof window === "undefined" ? undefined : window.matchMedia?.(PHONE_QUERY);

export const isPhone = (): boolean => query()?.matches ?? false;

const subscribe = (onChange: () => void) => {
  const watched = query();
  watched?.addEventListener("change", onChange);
  return () => watched?.removeEventListener("change", onChange);
};

export const usePhone = (): boolean =>
  useSyncExternalStore(subscribe, isPhone, () => false);

export const prefersStill = (): boolean =>
  window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
