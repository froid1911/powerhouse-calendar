/**
 * Days, weeks or months beside each other: they follow a finger sideways and
 * snap into place. What scrolls up and down is left to the browser. Two
 * fingers make the hours higher or lower.
 */
import {
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { prefersStill } from "./screen.js";
import {
  EDGE,
  EDGE_SWIPE,
  landing,
  leansSide,
  pinched,
  speedometer,
  wayOf,
  type Pinch,
} from "./touch.js";

const SLIDE = "transform 260ms cubic-bezier(0.2, 0.75, 0.25, 1)";
/** What uses a finger itself. */
const OWN_TOUCH = "[data-mark], input, select, textarea";

export type Zoom = {
  /** What scrolls through the hours. */
  scroller: RefObject<HTMLElement | null>;
  hour: () => number;
  low: () => number;
  set: (hour: number) => void;
  done: () => void;
};

/**
 * `at` counts the pages: 0 is the first one shown, -1 the one before it.
 * `settled` follows it once the page has begun to slide. What isn't shown goes
 * by that: `inert` makes the browser go over all that is in a page, and the
 * finger that let go would wait for it.
 * Without `onEdge`, a swipe from the left edge turns the page as well.
 */
export function usePager(
  at: number,
  onPage: (by: -1 | 1) => void,
  onEdge?: () => void,
  zoom?: Zoom,
) {
  const [surface, setSurface] = useState<HTMLElement | null>(null);
  const tracks = useRef(new Set<HTMLElement>());
  const shown = useRef(at);
  const settled = useDeferredValue(at);

  const place = (dx: number, slides: boolean) => {
    for (const track of tracks.current) {
      track.style.transition = slides && !prefersStill() ? SLIDE : "none";
      track.style.transform = `translate3d(calc(${-shown.current * 100}% + ${dx}px), 0, 0)`;
    }
  };
  const [track] = useState(() => (element: HTMLElement | null) => {
    if (!element) return;
    tracks.current.add(element);
    place(0, false);
    return () => void tracks.current.delete(element);
  });

  useLayoutEffect(() => {
    const by = Math.abs(at - shown.current);
    shown.current = at;
    if (by > 0) place(0, by === 1);
  }, [at]);

  const now = useRef({ onPage, onEdge, zoom });
  useLayoutEffect(() => {
    now.current = { onPage, onEdge, zoom };
  });

  useEffect(() => {
    if (!surface) return;
    let mode: "maybe" | "side" | "edge" | "opened" | "zoom" | null = null;
    let from = { x: 0, y: 0 };
    let moved = 0;
    /** Where the page was when it was taken hold of, on its way or not. */
    let held = 0;
    let pinch: Pinch | null = null;
    const pace = speedometer();

    /** How far the page is from its place at this moment. */
    const offset = () => {
      const [first] = tracks.current;
      if (!first) return 0;
      const { transform } = getComputedStyle(first);
      if (!transform || transform === "none") return 0;
      return (
        new DOMMatrixReadOnly(transform).m41 + shown.current * first.offsetWidth
      );
    };
    const between = (touches: TouchList) => {
      const [a, b] = Array.from(touches);
      const box = now.current.zoom?.scroller.current?.getBoundingClientRect();
      return {
        distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
        y: (a.clientY + b.clientY) / 2 - (box?.top ?? 0),
      };
    };

    const onStart = (event: TouchEvent) => {
      const { touches } = event;
      if ((event.target as Element).closest(OWN_TOUCH)) {
        mode = null;
        return;
      }
      const { zoom: zoomer } = now.current;
      const area = zoomer?.scroller.current;
      if (touches.length === 2 && zoomer && area) {
        if (event.cancelable) event.preventDefault();
        if (mode === "side") place(0, true);
        const { distance, y } = between(touches);
        const hour = zoomer.hour();
        pinch = { hour, distance, focus: (area.scrollTop + y) / hour };
        mode = "zoom";
        return;
      }
      if (touches.length !== 1) return;
      const [touch] = Array.from(touches);
      from = { x: touch.clientX, y: touch.clientY };
      mode = "maybe";
      pace.reset();
    };
    const onMove = (event: TouchEvent) => {
      const { zoom: zoomer } = now.current;
      if (mode === "zoom") {
        if (event.cancelable) event.preventDefault();
        const area = zoomer?.scroller.current;
        if (!pinch || !zoomer || !area || event.touches.length < 2) return;
        const next = pinched(pinch, between(event.touches), zoomer.low());
        zoomer.set(next.hour);
        area.scrollTop = next.scrollTop;
        return;
      }
      if (!mode) return;
      const [touch] = Array.from(event.touches);
      const [x, dx] = [touch.clientX, touch.clientX - from.x];
      if (mode === "maybe") {
        const dy = touch.clientY - from.y;
        const way = wayOf(dx, dy);
        if (way === "up") mode = null;
        if (leansSide(dx, dy) && event.cancelable) event.preventDefault();
        if (way !== "side") return;
        const isEdge =
          now.current.onEdge &&
          dx > 0 &&
          from.x - surface.getBoundingClientRect().left < EDGE;
        mode = isEdge ? "edge" : "side";
        held = offset() - dx;
      }
      if (event.cancelable) event.preventDefault();
      if (mode === "opened") return;
      if (mode === "edge") {
        if (dx < EDGE_SWIPE) return;
        // Until the finger is lifted, what is left of its way is no scroll.
        mode = "opened";
        now.current.onEdge?.();
        return;
      }
      moved = dx;
      pace.add(x, event.timeStamp);
      place(held + dx, false);
    };
    const onEnd = (event: TouchEvent) => {
      if (mode === "zoom" && event.touches.length < 2) {
        pinch = null;
        mode = null;
        now.current.zoom?.done();
        return;
      }
      if (mode === "side" && event.touches.length === 0) {
        const width = surface.offsetWidth;
        const by =
          event.type === "touchcancel"
            ? 0
            : landing(moved, pace.speed(event.timeStamp), width);
        if (by === 0) place(0, true);
        else now.current.onPage(by);
      }
      if (event.touches.length === 0) mode = null;
    };

    const eager = { passive: false } as const;
    surface.addEventListener("touchstart", onStart, eager);
    surface.addEventListener("touchmove", onMove, eager);
    surface.addEventListener("touchend", onEnd);
    surface.addEventListener("touchcancel", onEnd);
    // Safari's own pinch would make the whole page larger.
    const onGesture = (event: Event) => event.preventDefault();
    surface.addEventListener("gesturestart", onGesture, eager);
    return () => {
      surface.removeEventListener("touchstart", onStart);
      surface.removeEventListener("touchmove", onMove);
      surface.removeEventListener("touchend", onEnd);
      surface.removeEventListener("touchcancel", onEnd);
      surface.removeEventListener("gesturestart", onGesture);
    };
  }, [surface]);

  // The one that came into view shows at once, the ones beside it a bit later.
  const pages = [...new Set([settled - 1, settled, settled + 1, at])].sort(
    (a, b) => a - b,
  );
  return { surface: setSurface, track, pages, settled };
}
