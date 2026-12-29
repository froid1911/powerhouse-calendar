/**
 * One button that takes the meeting into the guest's own calendar, whichever
 * that is. Plain links: nothing of these companies is loaded or asked before a
 * press, so the signs are our own.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Icon, type IconName } from "../calendar/components/icons.js";
import { useDismiss } from "../calendar/components/ui.js";
import type { Card } from "./lib/guest-api.js";
import {
  entryOf,
  googleLink,
  microsoft365Link,
  outlookLink,
  saveFile,
  type Entry,
} from "./lib/own-calendar.js";

type App = {
  name: string;
  icon: IconName;
  color: string;
  /** Without one it is a file. */
  link?: (entry: Entry) => string;
  /** Takes only one date of a repeating event. */
  onlyNext?: boolean;
};

const APPS: readonly App[] = [
  {
    name: "Google Calendar",
    icon: "calendar",
    color: "bg-[#1a73e8]",
    link: googleLink,
  },
  {
    name: "Outlook",
    icon: "mail",
    color: "bg-[#0f6cbd]",
    link: outlookLink,
    onlyNext: true,
  },
  {
    name: "Microsoft 365",
    icon: "briefcase",
    color: "bg-[#c43e1c]",
    link: microsoft365Link,
    onlyNext: true,
  },
  { name: "Apple and others", icon: "download", color: "bg-[#5f6368]" },
];

const ROW =
  "flex min-h-14 w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition hover:bg-(--cal-hover)";

function Row({ app, note }: { app: App; note: ReactNode }) {
  return (
    <>
      <span
        className={`grid size-9 shrink-0 place-items-center rounded-[10px] text-white ${app.color}`}
      >
        <Icon name={app.icon} className="text-lg" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{app.name}</span>
        {note && <span className="block text-xs text-(--cal-dim)">{note}</span>}
      </span>
      {app.link && (
        <Icon name="open" className="shrink-0 text-base text-(--cal-dim)" />
      )}
    </>
  );
}

export function CalendarList({
  entry,
  repeats,
  onDone,
}: {
  entry: Entry;
  repeats: boolean;
  onDone: () => void;
}) {
  return (
    <ul>
      {APPS.map((app) => {
        const note = !app.link
          ? "Saves a file that your calendar opens"
          : repeats && app.onlyNext && "Adds only the next date";
        const row = <Row app={app} note={note} />;
        return (
          <li key={app.name}>
            {app.link ? (
              <a
                href={app.link(entry)}
                target="_blank"
                rel="noopener noreferrer"
                className={ROW}
                onClick={onDone}
              >
                {row}
              </a>
            ) : (
              <button
                type="button"
                className={ROW}
                onClick={() => {
                  saveFile(entry);
                  onDone();
                }}
              >
                {row}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Panel({
  id,
  label,
  onClose,
  children,
}: {
  id: string;
  label: string;
  onClose: (byKey: boolean) => void;
  children: ReactNode;
}) {
  // The button is inside what counts as "here": it closes the list itself.
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.scrollIntoView({ block: "nearest" });
    // Where the keyboard goes on. A finger sees no frame by this.
    list.current?.querySelector<HTMLElement>("a")?.focus({
      preventScroll: true,
    });
  }, []);
  return (
    <div
      ref={list}
      id={id}
      role="group"
      aria-label={label}
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose(true);
      }}
      className="absolute inset-x-0 top-full z-10 mt-2 scroll-mb-4 rounded-2xl border border-(--cal-line) bg-(--cal-surface) p-1.5 shadow-xl"
    >
      {children}
    </div>
  );
}

export function AddToCalendar({
  card,
  url,
  isMoved,
  isNext,
}: {
  card: Card;
  /** The whole guest link. */
  url: string;
  /** Their entry has the old time. */
  isMoved: boolean;
  /** Whether this is what they would do now, after their answer. */
  isNext: boolean;
}) {
  const [isOpen, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const box = useDismiss<HTMLDivElement>(() => setOpen(false));
  const id = useId();
  const entry = entryOf(card, url);
  if (!entry) return null;
  const label = isMoved ? "Add the new time to calendar" : "Add to calendar";
  return (
    <div>
      <div ref={box} className="relative">
        <button
          ref={button}
          type="button"
          aria-expanded={isOpen}
          aria-controls={isOpen ? id : undefined}
          onClick={() => setOpen(!isOpen)}
          className={`flex h-14 w-full items-center justify-center gap-2.5 rounded-2xl px-5 text-base font-medium shadow-sm transition ${
            isNext
              ? "bg-(--cal-accent) text-(--cal-on-accent) hover:brightness-110"
              : "bg-(--cal-soft) text-(--cal-on-soft) hover:brightness-105"
          }`}
        >
          <Icon name="calendar" className="text-xl" />
          {label}
          <Icon
            name="down"
            className={`text-lg transition-transform motion-reduce:transition-none! ${isOpen ? "rotate-180" : ""}`}
          />
        </button>
        {isOpen && (
          <Panel
            id={id}
            label={label}
            onClose={(byKey) => {
              setOpen(false);
              if (byKey) button.current?.focus();
            }}
          >
            <CalendarList
              entry={entry}
              repeats={!!card.repeats}
              onDone={() => setOpen(false)}
            />
          </Panel>
        )}
      </div>
      {isMoved && (
        <p className="mt-2 text-center text-sm text-(--cal-dim)">
          The old entry stays there until you delete it.
        </p>
      )}
    </div>
  );
}
