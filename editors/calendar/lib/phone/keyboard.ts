/**
 * A phone's keyboard lies over the page, and the browser pushes the page up
 * under it. While the calendar is open the page gets as high as what the
 * keyboard leaves free. Older iPhones don't know this, and do as ever, and so
 * does a phone on its side, where next to nothing would be left.
 */
import { useEffect } from "react";

const WISH = "interactive-widget";

/** By the screen: an open keyboard makes an upright window wider than high. */
const isUpright = (): boolean =>
  screen.orientation?.type.startsWith("portrait") ??
  screen.width < screen.height;

/** Until the returned call, which puts Connect's own line back. */
function askForRoom(): () => void {
  const meta = document.head.querySelector<HTMLMetaElement>(
    'meta[name="viewport"]',
  );
  if (!meta || meta.content.includes(WISH)) return () => undefined;
  const before = meta.content;
  const ours = `${before}, ${WISH}=resizes-content`;
  meta.content = ours;
  return () => {
    // Whoever wrote another one meanwhile keeps it.
    if (meta.content === ours) meta.content = before;
  };
}

export function useRoomForKeyboard(on: boolean): void {
  useEffect(() => {
    if (!on) return;
    let putBack: (() => void) | null = null;
    const onTurn = () => {
      if (isUpright()) putBack ??= askForRoom();
      else {
        putBack?.();
        putBack = null;
      }
    };
    onTurn();
    const left = new AbortController();
    const { signal } = left;
    screen.orientation?.addEventListener("change", onTurn, { signal });
    window.addEventListener("resize", onTurn, { signal });
    return () => {
      left.abort();
      putBack?.();
    };
  }, [on]);
}
