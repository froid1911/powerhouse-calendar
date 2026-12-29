/** How the pictures of a call are arranged: the choice, and what opens it. */
import {
  type ReactNode,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  type Layout,
  layoutAfter,
  LAYOUTS,
  limitsTiles,
  tileCounts,
} from "../../lib/call/call-layout.js";
import { useVoiceOptions, voiceOptions } from "../../lib/call/voice-options.js";
import { Field, IconButton, useDismiss } from "../ui.js";

/** A tile in a drawing. */
const Box = (at: { x: number; y: number; width: number; height: number }) => (
  <rect rx={2} {...at} />
);

const DRAWINGS: Record<Layout, ReactNode> = {
  auto: (
    <>
      <Box x={3} y={3} width={24} height={14} />
      <Box x={29} y={3} width={24} height={14} />
      <Box x={16} y={19} width={24} height={14} />
    </>
  ),
  tiled: (
    <>
      {[3, 21, 39].map((x) =>
        [6, 19].map((y) => (
          <Box key={`${x}/${y}`} x={x} y={y} width={16} height={11} />
        )),
      )}
    </>
  ),
  spotlight: <Box x={3} y={3} width={50} height={30} />,
  sidebar: (
    <>
      <Box x={3} y={3} width={36} height={30} />
      {[3, 13.5, 24].map((y) => (
        <Box key={y} x={41} y={y} width={12} height={9} />
      ))}
    </>
  ),
};

/** The same in the call and in its settings. */
export function LayoutChoice({
  onChoose,
}: {
  /** Also called for the layout that is on already. */
  onChoose?: () => void;
}) {
  const { layout, tiles } = useVoiceOptions();
  const counts = tileCounts(voiceOptions.phone);
  const isLimited = limitsTiles(layout);
  const id = useId();
  const choose = (next: Layout) => {
    voiceOptions.set({ layout: next });
    onChoose?.();
  };
  return (
    <>
      <div
        role="radiogroup"
        aria-label="Layout"
        className="mb-4 grid grid-cols-2 gap-2"
      >
        {LAYOUTS.map((one) => {
          const isChosen = one.id === layout;
          return (
            <button
              key={one.id}
              type="button"
              role="radio"
              data-layout={one.id}
              aria-checked={isChosen}
              aria-label={one.name}
              aria-describedby={`${id}-${one.id}`}
              tabIndex={isChosen ? 0 : -1}
              onClick={() => choose(one.id)}
              onKeyDown={(event) => {
                const next = layoutAfter(one.id, event.key);
                if (!next) return;
                event.preventDefault();
                choose(next);
                event.currentTarget.parentElement
                  ?.querySelector<HTMLElement>(`[data-layout="${next}"]`)
                  ?.focus();
              }}
              className={`flex min-w-0 flex-col items-start rounded-xl border-2 bg-(--cal-hover) p-2.5 text-left text-sm ${isChosen ? "border-(--cal-accent)" : "border-transparent"}`}
            >
              <svg
                viewBox="0 0 56 36"
                width={56}
                height={36}
                fill="currentColor"
                aria-hidden="true"
                className={`mb-1.5 ${isChosen ? "text-(--cal-accent)" : "text-(--cal-dim)"}`}
              >
                {DRAWINGS[one.id]}
              </svg>
              <span className="font-medium">{one.name}</span>
              <span id={`${id}-${one.id}`} className="text-xs text-(--cal-dim)">
                {one.line}
              </span>
            </button>
          );
        })}
      </div>
      {/* The other two show as many as there is room for. */}
      <div className={isLimited ? undefined : "opacity-50"}>
        <Field label={`Tiles at most · ${tiles}`}>
          <input
            type="range"
            min={0}
            max={counts.length - 1}
            value={counts.indexOf(tiles)}
            disabled={!isLimited}
            aria-valuetext={`${tiles}`}
            className="w-full accent-(--cal-accent)"
            onChange={(event) =>
              voiceOptions.set({ tiles: counts[event.target.valueAsNumber] })
            }
          />
        </Field>
      </div>
    </>
  );
}

/** The button in the bar of a call. Its choice opens above the whole bar. */
export function LayoutButton({ onChoose }: { onChoose: () => void }) {
  const [isOpen, setOpen] = useState(false);
  // Around the button too: a press on it closes the choice by itself.
  const ref = useDismiss<HTMLDivElement>(() => setOpen(false));
  return (
    // From 640 to 768 pixels the bar of a member is full.
    <div ref={ref} className="sm:max-md:hidden!">
      <IconButton
        icon="layout"
        label="Layout"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={() => setOpen(!isOpen)}
        className="aria-expanded:text-(--cal-accent)!"
      />
      {isOpen && <LayoutMenu onChoose={onChoose} />}
    </div>
  );
}

function LayoutMenu({ onChoose }: { onChoose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const menu = ref.current;
    const button = menu?.parentElement?.querySelector("button");
    menu?.querySelector<HTMLElement>("[aria-checked=true]")?.focus();
    return () => {
      if (menu?.contains(document.activeElement)) button?.focus();
    };
  }, []);
  return (
    <div
      ref={ref}
      role="dialog"
      aria-label="Layout"
      className="cal-pop absolute right-5 bottom-full z-30 max-h-[60dvh] w-80 max-w-[calc(100%-1.5rem)] overflow-y-auto rounded-2xl bg-(--cal-raised) p-4 text-left shadow-(--cal-shadow) max-sm:right-auto! max-sm:left-1/2! max-sm:-translate-x-1/2!"
    >
      <LayoutChoice onChoose={onChoose} />
    </div>
  );
}
