/**
 * Short words about what has just happened. They show for a moment, in the
 * app's own look (components/Toaster.tsx), and go by themselves.
 */
import { useSyncExternalStore } from "react";

export type ToastKind = "success" | "info" | "error";
export type Toast = {
  id: number;
  text: string;
  kind: ToastKind;
  /** On its way out. */
  isLeaving: boolean;
};

/** One has seen "Link copied" soon, but reads why something failed. */
const STAYS: Record<ToastKind, number> = {
  success: 4000,
  info: 8000,
  error: 8000,
};
const STAYS_AFTER_A_LOOK = 2500;
/** As long as it takes in toast.css. */
const LEAVES = 160;
const MOST = 3;

let toasts: readonly Toast[] = [];
let count = 0;
const timers = new Map<number, ReturnType<typeof setTimeout>>();
const listeners = new Set<() => void>();

function set(next: readonly Toast[]): void {
  toasts = next;
  for (const listener of listeners) listener();
}

function after(id: number, wait: number, act: (id: number) => void): void {
  clearTimeout(timers.get(id));
  timers.set(
    id,
    setTimeout(() => act(id), wait),
  );
}

function take(id: number): void {
  clearTimeout(timers.get(id));
  timers.delete(id);
  set(toasts.filter((toast) => toast.id !== id));
}

/** Gives its id. The same words again, as after ten presses, stand there once. */
export function showToast(text: string, kind: ToastKind = "success"): number {
  for (const old of toasts.filter((toast) => toast.text === text)) take(old.id);
  for (const old of toasts.slice(0, Math.max(0, toasts.length + 1 - MOST)))
    take(old.id);
  const id = ++count;
  set([...toasts, { id, text, kind, isLeaving: false }]);
  after(id, STAYS[kind], dismissToast);
  return id;
}

export function dismissToast(id: number): void {
  set(
    toasts.map((toast) =>
      toast.id === id ? { ...toast, isLeaving: true } : toast,
    ),
  );
  after(id, LEAVES, take);
}

/** While somebody points at one or is in it, none goes. */
export function holdToasts(isHeld: boolean): void {
  for (const { id, isLeaving } of toasts)
    if (isLeaving) continue;
    else if (isHeld) clearTimeout(timers.get(id));
    else after(id, STAYS_AFTER_A_LOOK, dismissToast);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const now = () => toasts;

export const useToasts = (): readonly Toast[] =>
  useSyncExternalStore(subscribe, now, now);
