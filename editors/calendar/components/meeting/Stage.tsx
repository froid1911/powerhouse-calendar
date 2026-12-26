import { useEffect, useRef, useState } from "react";
import { tileGrid } from "../../../../lib/layout.js";
import type { Person } from "../../lib/livekit.js";
import { VideoTile } from "./VideoTile.js";

const GAP = 12;
/** More people than this share the last page of the grid as a count. */
const MAX_TILES = 25;

type Tile = { key: string; person: Person; source: "camera" | "screen" };

function useSize() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      setSize({
        width: entry.contentRect.width,
        height: entry.contentRect.height,
      });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, size] as const;
}

export function Stage({
  people,
  raisedHands,
}: {
  people: Person[];
  raisedHands: string[];
}) {
  const [ref, size] = useSize();
  const [pin, setPin] = useState<string | null>(null);

  const cameras: Tile[] = people.map((person) => ({
    key: `${person.id}:camera`,
    person,
    source: "camera",
  }));
  const screens: Tile[] = people
    .filter((person) => person.screen)
    .map((person) => ({
      key: `${person.id}:screen`,
      person,
      source: "screen",
    }));
  const all = [...screens, ...cameras];
  // A shared screen takes the stage, unless the reader pinned something else.
  const main = all.find((tile) => tile.key === pin) ?? screens[0];
  const rest = all.filter((tile) => tile !== main);

  const tile = (
    item: Tile,
    style?: React.CSSProperties,
    className?: string,
  ) => (
    <VideoTile
      key={item.key}
      person={item.person}
      source={item.source}
      handRaised={raisedHands.includes(item.person.id)}
      pinned={pin === item.key}
      onPin={
        people.length > 1 || screens.length > 0
          ? () => setPin(pin === item.key ? null : item.key)
          : undefined
      }
      style={style}
      className={className}
    />
  );

  if (main) {
    const strip = rest.slice(0, MAX_TILES);
    return (
      <div ref={ref} className="flex size-full gap-3 max-md:flex-col">
        <div className="min-h-0 min-w-0 flex-1">
          {tile(main, undefined, "size-full")}
        </div>
        {strip.length > 0 && (
          <div className="flex shrink-0 gap-3 overflow-auto max-md:h-28 md:w-60 md:flex-col">
            {strip.map((item) =>
              tile(
                item,
                undefined,
                "aspect-video shrink-0 max-md:h-full md:w-full",
              ),
            )}
          </div>
        )}
      </div>
    );
  }

  const shown = cameras.slice(
    0,
    cameras.length > MAX_TILES ? MAX_TILES - 1 : MAX_TILES,
  );
  const hidden = cameras.length - shown.length;
  const grid = tileGrid(
    shown.length + (hidden > 0 ? 1 : 0),
    size.width,
    size.height,
    GAP,
  );
  const box = { width: grid.tileWidth, height: grid.tileHeight };
  return (
    <div
      ref={ref}
      className="flex size-full flex-wrap content-center items-center justify-center gap-3 overflow-hidden"
    >
      {size.width > 0 && shown.map((item) => tile(item, box))}
      {size.width > 0 && hidden > 0 && (
        <div
          style={box}
          className="grid place-items-center rounded-2xl bg-(--cal-raised) text-lg"
        >
          {hidden} more
        </div>
      )}
    </div>
  );
}
