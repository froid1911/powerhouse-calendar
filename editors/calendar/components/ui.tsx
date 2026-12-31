import type {
  ButtonHTMLAttributes,
  ComponentProps,
  MouseEvent as ReactMouseEvent,
  ReactNode,
  SelectHTMLAttributes,
} from "react";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { isBeside } from "../lib/beside.js";
import { initials } from "../lib/schedule.js";
import { Icon, type IconName } from "./icons.js";

const BUTTONS = {
  primary: "bg-(--cal-accent) text-(--cal-on-accent) hover:brightness-110",
  soft: "bg-(--cal-soft) text-(--cal-on-soft) hover:brightness-105",
  outline:
    "border border-(--cal-dim)/40 text-(--cal-ink) hover:bg-(--cal-hover)",
  plain: "text-(--cal-accent) hover:bg-(--cal-hover)",
  danger: "text-(--cal-danger) hover:bg-(--cal-hover)",
};

export function Button({
  variant = "outline",
  icon,
  className = "",
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: keyof typeof BUTTONS;
  icon?: IconName;
}) {
  return (
    <button
      type="button"
      className={`inline-flex h-10 items-center justify-center gap-2 rounded-full px-5 text-sm font-medium whitespace-nowrap transition disabled:pointer-events-none disabled:opacity-50 ${icon ? "pl-4" : ""} ${BUTTONS[variant]} ${className}`}
      {...props}
    >
      {icon && <Icon name={icon} className="text-lg" />}
      {children}
    </button>
  );
}

export function IconButton({
  icon,
  label,
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: IconName;
  label: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`grid size-10 shrink-0 place-items-center rounded-full text-(--cal-dim) transition hover:bg-(--cal-hover) hover:text-(--cal-ink) disabled:pointer-events-none disabled:opacity-40 ${className}`}
      {...props}
    >
      <Icon name={icon} />
    </button>
  );
}

// An iPhone zooms into fields with smaller letters than 16 pixels.
const FIELD =
  "h-10 w-full min-w-0 rounded-lg border border-(--cal-line) bg-(--cal-surface) px-3 text-sm pointer-coarse:text-base! text-(--cal-ink) placeholder:text-(--cal-dim)";

export function Input({ className = "", ...props }: ComponentProps<"input">) {
  return <input className={`${FIELD} ${className}`} {...props} />;
}

export function Select({
  className = "",
  ...props
}: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={`${FIELD} pr-8 ${className}`} {...props} />;
}

export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label className="block text-sm">
      <span className="mb-1.5 block font-medium">{label}</span>
      {children}
      {hint && (
        <span className="mt-1 block text-xs text-(--cal-dim)">{hint}</span>
      )}
    </label>
  );
}

const HUES = ["", "leaf", "grape", "coral", "rose", "slate"];

/** The same person has the same colour everywhere. */
export function hueOf(id: string): string {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  return HUES[hash % HUES.length];
}

export function Avatar({
  id,
  name,
  className = "size-8 text-xs",
}: {
  id: string;
  name: string;
  className?: string;
}) {
  return (
    <span
      data-hue={hueOf(id)}
      aria-hidden="true"
      className={`grid shrink-0 place-items-center rounded-full bg-(--hue) font-semibold text-(--hue-ink) ${className}`}
    >
      {initials(name)}
    </span>
  );
}

/** Beside the name of whoever has no account. */
export function GuestMark({ className = "" }: { className?: string }) {
  return (
    <span
      className={`shrink-0 rounded-md px-1.5 text-xs leading-5 font-medium ${className || "bg-(--cal-hover) text-(--cal-ink)"}`}
    >
      Guest
    </span>
  );
}

export function Notice({ children }: { children: ReactNode }) {
  return (
    <p
      role="alert"
      className="rounded-lg bg-(--cal-danger)/10 px-3 py-2 text-sm text-(--cal-danger)"
    >
      {children}
    </p>
  );
}

const isOutside = (event: ReactMouseEvent<HTMLDialogElement>) =>
  event.target === event.currentTarget &&
  isBeside(event.currentTarget.getBoundingClientRect(), event);

/**
 * A modal dialog on the browser's own `<dialog>`: focus stays inside, Escape
 * and a click outside close it.
 */
export function Dialog({
  title,
  onClose,
  outside = "close",
  children,
  footer,
  className = "max-w-lg",
}: {
  title: string;
  onClose: () => void;
  /** What a click outside does: with unsaved changes the dialog asks first. */
  outside?: "close" | "ask" | "stay";
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [asking, setAsking] = useState(false);
  const pressedOutside = useRef(false);
  const lastFocus = useRef<Element | null>(null);
  function keepEditing() {
    setAsking(false);
    if (lastFocus.current instanceof HTMLElement) lastFocus.current.focus();
  }
  /** Escape and the cross ask as well, where something would be lost. */
  function leave() {
    if (asking) keepEditing();
    else if (outside === "close") onClose();
    else if (outside === "ask") {
      lastFocus.current = document.activeElement;
      setAsking(true);
    }
  }
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    // React focuses `autoFocus` before the dialog opens, when nothing can take it.
    dialog?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onKeyDown={(event) => {
        // The browser closes a dialog on a second Escape without asking us.
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        leave();
      }}
      onCancel={(event) => {
        event.preventDefault();
        leave();
      }}
      onPointerDown={(event) => {
        pressedOutside.current = isOutside(event);
        if (pressedOutside.current && !asking)
          lastFocus.current = document.activeElement;
      }}
      onClick={(event) => {
        // Selecting text may end outside, and the second half of a double
        // click on the calendar lands beside the dialog that the first opened.
        if (!pressedOutside.current || !isOutside(event) || event.detail > 1)
          return;
        if (outside === "close") onClose();
        if (outside === "ask") setAsking(true);
      }}
      className={`cal-pop m-auto max-h-[92dvh] w-[calc(100%-1.5rem)] flex-col overflow-hidden rounded-3xl bg-(--cal-raised) text-(--cal-ink) shadow-(--cal-shadow) backdrop:bg-black/45 open:flex ${className}`}
    >
      <header className="flex items-center justify-between gap-4 py-4 pr-4 pl-6">
        <h2 id={titleId} className="text-xl font-medium">
          {title}
        </h2>
        <IconButton icon="close" label="Close" onClick={leave} />
      </header>
      <div
        className="min-h-0 flex-1 overflow-y-auto px-6 pb-6"
        onPointerDown={() => setAsking(false)}
      >
        {children}
      </div>
      {(footer || asking) && (
        <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-(--cal-line) px-6 py-4">
          {asking ? (
            <>
              <p
                role="alert"
                className="mr-auto text-sm font-medium max-sm:w-full"
              >
                Discard your changes?
              </p>
              <Button variant="danger" onClick={onClose}>
                Discard
              </Button>
              <Button variant="primary" autoFocus onClick={keepEditing}>
                Keep editing
              </Button>
            </>
          ) : (
            footer
          )}
        </footer>
      )}
    </dialog>
  );
}

/** Calls `onClose` on Escape and on a press outside the element. */
export function useDismiss<T extends HTMLElement>(
  onClose: () => void,
  outside = true,
) {
  const ref = useRef<T>(null);
  const close = useEffectEvent(onClose);
  useEffect(() => {
    const onPress = (event: PointerEvent) => {
      if (
        outside &&
        event.target instanceof Node &&
        !ref.current?.contains(event.target)
      )
        close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("pointerdown", onPress, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPress, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [outside]);
  return ref;
}

export function Spinner({ label }: { label: string }) {
  return (
    <div
      role="status"
      className="flex items-center gap-3 text-sm text-(--cal-dim)"
    >
      <span className="size-5 animate-spin rounded-full border-2 border-(--cal-line) border-t-(--cal-accent)" />
      {label}
    </div>
  );
}
