/**
 * Tells Connect's page around the calendar how the calendar is shown, as an
 * attribute of the page itself, which calendar.css goes by. Power Chat does
 * the same with marks of its own.
 */
import { useEffect, useLayoutEffect } from "react";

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
 * iOS takes the colour behind the clock from what is fixed or sticky at the
 * upper edge, as the calendar's heading is, and keeps it on a page that has nothing
 * there, as Connect's first page. So that page's own colour lies there for a
 * moment as the app goes. Only iPhones and iPads know -webkit-touch-callout.
 */
export function clearEdge(): void {
  if (!globalThis.CSS?.supports?.("-webkit-touch-callout", "none")) return;
  const strip = document.createElement("div");
  strip.style.cssText =
    "position:fixed;top:0;left:0;right:0;height:12px;pointer-events:none";
  strip.style.backgroundColor = getComputedStyle(
    document.documentElement,
  ).backgroundColor;
  document.body.append(strip);
  requestAnimationFrame(() => setTimeout(() => strip.remove(), 100));
}

/** Calls it when the calendar goes. */
export function useClearEdge(): void {
  useEffect(() => clearEdge, []);
}

/**
 * Keeps something empty behind <body>. After each step in the history Connect
 * puts something there for a moment, to read a colour. <body> would stop being
 * the last child then, and as Connect has a style for whatever stands in
 * something that isn't (its notices), the browser would go over the styles of
 * the whole page, twice.
 */
export function useBehindBody(): void {
  useLayoutEffect(() => {
    const last = document.createElement("template");
    document.documentElement.append(last);
    return () => last.remove();
  }, []);
}

/** What the bar covered last. It mostly does again, so the sidebar starts with it. */
const room = { "--cal-bar": "0px", "--cal-bar-side": "0px" };

/**
 * How much of the page Connect's bar of apps covers, below or on the left, for
 * the sidebar to end there. Call it after the marks it goes by.
 */
export function useBarRoom(on: boolean): void {
  useLayoutEffect(() => {
    const bar =
      on && document.querySelector<HTMLElement>("[data-connect-sidebar]");
    if (!bar) return;
    // Said to the sidebar alone, and only where it changes: at the top of the
    // page all of it would listen.
    const sidebar = document.querySelector<HTMLElement>(".cal-drawer");
    if (!sidebar) return;
    const { style } = sidebar;
    const write = () => {
      for (const [name, value] of Object.entries(room))
        if (style.getPropertyValue(name) !== value)
          style.setProperty(name, value);
    };
    const measure = () => {
      const covers = getComputedStyle(bar).position === "fixed";
      const isBelow = bar.offsetWidth > bar.offsetHeight;
      const pixels = (counts: boolean, size: number) =>
        `${covers && counts ? size : 0}px`;
      room["--cal-bar"] = pixels(isBelow, bar.offsetHeight);
      room["--cal-bar-side"] = pixels(!isBelow, bar.offsetWidth);
      write();
    };
    write();
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => observer.disconnect();
  }, [on]);
}
