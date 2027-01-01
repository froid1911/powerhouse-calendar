import { useEffect, useLayoutEffect, useRef } from "react";
import {
  dismissToast,
  holdToasts,
  useToasts,
  type ToastKind,
} from "../lib/toast.js";

const CIRCLE = "M12 3.5a8.5 8.5 0 100 17 8.5 8.5 0 000-17z";
const SIGNS: Record<ToastKind, string> = {
  success: `${CIRCLE}M8.3 12.3l2.5 2.5 4.9-5.2`,
  info: `${CIRCLE}M12 11.2v5M12 7.8v.01`,
  error: `${CIRCLE}M12 7.8v5M12 16.2v.01`,
};
const CROSS = "M7 7l10 10M17 7L7 17";

const sign = (path: string) => (
  <svg
    viewBox="0 0 24 24"
    width="20"
    height="20"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.8}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d={path} />
  </svg>
);

/** Where the app ends on the screen, or the keyboard of a phone begins. */
function placeIn(app: DOMRect): { left: number; bottom: number } {
  const seen = window.visualViewport;
  const end = seen ? seen.offsetTop + seen.height : window.innerHeight;
  return {
    left: app.left,
    bottom: window.innerHeight - Math.min(app.bottom, end),
  };
}

/**
 * The app's short messages (lib/toast.ts), at its bottom left: what one
 * presses in a dialog is at the right. Once, at the root of the app.
 */
export function Toaster() {
  const toasts = useToasts();
  const layer = useRef<HTMLDivElement>(null);
  const shown = toasts.map(({ id }) => id).join();
  useLayoutEffect(() => {
    const box = layer.current;
    const app = box?.parentElement?.getBoundingClientRect();
    if (!box || !app) return;
    const isOpen = box.matches(":popover-open");
    if (!shown) {
      if (isOpen) box.hidePopover();
      return;
    }
    const { left, bottom } = placeIn(app);
    box.style.setProperty("--toast-left", `${left}px`);
    box.style.setProperty("--toast-bottom", `${bottom}px`);
    // Shown anew, it lies over a dialog that opened since.
    if (isOpen && document.querySelector("dialog:modal")) box.hidePopover();
    if (!box.matches(":popover-open")) box.showPopover();
  }, [shown]);
  useEffect(() => () => holdToasts(false), []);
  return (
    <>
      {/* It is always there, so that a screen reader notices new words. */}
      <p role="status" className="sr-only">
        {toasts.at(-1)?.text}
      </p>
      <div
        ref={layer}
        popover="manual"
        className="cal-toasts"
        onPointerEnter={() => holdToasts(true)}
        onPointerLeave={() => holdToasts(false)}
        onFocus={() => holdToasts(true)}
        onBlur={() => holdToasts(false)}
      >
        {toasts.map(({ id, text, kind, isLeaving }) => (
          <div
            key={id}
            className="cal-toast"
            data-kind={kind}
            data-leaving={isLeaving || undefined}
          >
            {sign(SIGNS[kind])}
            <span>{text}</span>
            <button
              type="button"
              aria-label="Close this message"
              onClick={() => dismissToast(id)}
            >
              {sign(CROSS)}
            </button>
          </div>
        ))}
      </div>
    </>
  );
}
