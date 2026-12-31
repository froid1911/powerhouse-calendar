/**
 * Tells Connect's page around the calendar how the calendar is shown, as an
 * attribute of the page itself, which calendar.css goes by. Power Chat does
 * the same with marks of its own.
 */
import { useLayoutEffect } from "react";

type Mark = "data-cal-full" | "data-cal-nav" | "data-cal-nav-leaving";

export function usePageMark(mark: Mark, on: boolean): void {
  useLayoutEffect(() => {
    if (!on) return;
    const root = document.documentElement;
    root.setAttribute(mark, "");
    return () => root.removeAttribute(mark);
  }, [mark, on]);
}

/**
 * How much of the page Connect's bar of apps covers, below or on the left, for
 * the sidebar to end there. Call it after the marks it goes by.
 */
export function useBarRoom(on: boolean): void {
  useLayoutEffect(() => {
    const bar =
      on && document.querySelector<HTMLElement>("[data-connect-sidebar]");
    if (!bar) return;
    const { style } = document.documentElement;
    const measure = () => {
      const covers = getComputedStyle(bar).position === "fixed";
      const isBelow = bar.offsetWidth > bar.offsetHeight;
      const room = (counts: boolean, pixels: number) =>
        `${covers && counts ? pixels : 0}px`;
      style.setProperty("--cal-bar", room(isBelow, bar.offsetHeight));
      style.setProperty("--cal-bar-side", room(!isBelow, bar.offsetWidth));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => {
      observer.disconnect();
      style.removeProperty("--cal-bar");
      style.removeProperty("--cal-bar-side");
    };
  }, [on]);
}
