import { type ReactNode, useEffect, useRef, useState } from "react";
import { guestName } from "../../../../lib/call-guests.js";
import {
  type CallTile,
  placesOf,
  planOf,
  type Size,
  watchSpeakers,
} from "../../lib/call/call-layout.js";
import { useVoiceOptions } from "../../lib/call/voice-options.js";
import type { Person } from "../../lib/livekit.js";
import { IconButton } from "../ui.js";
import { VideoTile } from "./VideoTile.js";

/** The row that leads to the other pages, with the gap above it. */
const PAGES_HEIGHT = 52;

type Tile = CallTile & { person: Person };

const tileOf = (person: Person, source: "camera" | "screen"): Tile => ({
  id: `${person.id}:${source}`,
  userId: person.id,
  screen: source === "screen",
  video: !!person[source],
  mine: person.isLocal,
  person,
});

/** One line for any number of them. */
const namesOf = (people: Person[]) => {
  const names = people
    .slice(0, 2)
    .map(({ name, isGuest }) => (isGuest ? guestName(name) : name))
    .join(", ");
  return people.length > 2 ? `${names} and ${people.length - 2} more` : names;
};

function useSize() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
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

/** Who speaks, or was the last one who did, without oneself. */
function useSpeaker(people: Person[]) {
  const [speaker, setSpeaker] = useState<string | null>(null);
  const [watch] = useState(() => watchSpeakers(setSpeaker));
  useEffect(() => {
    const others = people.filter((person) => !person.isLocal);
    watch.look(
      new Set(others.filter((p) => p.speaking).map((p) => p.id)),
      others.map((p) => p.id),
    );
    return watch.stop;
  }, [watch, people]);
  return speaker;
}

type StageProps = {
  people: Person[];
  raisedHands: string[];
  /** The id of a tile that goes before the layout. */
  pin: string | null;
  onPin: (pin: string | null) => void;
  page: number;
  onPage: (page: number) => void;
  /** What is said above the pictures. */
  children?: ReactNode;
};

export function Stage(props: StageProps) {
  const [ref, size] = useSize();
  const speaker = useSpeaker(props.people);
  return (
    <div ref={ref} className="relative size-full">
      <Pictures {...props} size={size} speaker={speaker} />
    </div>
  );
}

/** The stage once its size is known. */
export function Pictures({
  people,
  raisedHands,
  pin,
  onPin,
  page: wantedPage,
  onPage,
  children,
  size,
  speaker,
}: StageProps & { size: Size; speaker: string | null }) {
  const { layout, tiles: most } = useVoiceOptions();
  const tiles = [
    ...people.filter((p) => p.screen).map((p) => tileOf(p, "screen")),
    ...people.map((p) => tileOf(p, "camera")),
  ];
  const arrange = (height: number) => {
    const room = { width: size.width, height };
    const plan = planOf(tiles, { layout, tiles: most }, pin, speaker, room);
    return placesOf(plan, tiles, wantedPage, room);
  };
  // The whole height decides whether there is a row for the pages. If what is
  // left did, a strip that moves to the side could bring it and take it forever.
  const whole = arrange(size.height);
  const { places, page, pages } =
    whole.pages > 1 ? arrange(Math.max(0, size.height - PAGES_HEIGHT)) : whole;
  const isMeasured = size.width > 0 && size.height > 0;

  const drawn = new Set(places.map(({ tile }) => tile.id));
  const unseen = isMeasured
    ? people.filter((p) => !p.isLocal && !drawn.has(tileOf(p, "camera").id))
    : [];
  const speaking = unseen.filter((p) => p.speaking);
  const raised = raisedHands.flatMap(
    (id) => unseen.find((p) => p.id === id) ?? [],
  );

  return (
    <>
      {isMeasured &&
        places.map(({ tile, large: _large, ...place }) => (
          <VideoTile
            key={tile.id}
            person={tile.person}
            source={tile.screen ? "screen" : "camera"}
            handRaised={raisedHands.includes(tile.userId)}
            pinned={pin === tile.id}
            onPin={
              tiles.length > 1 || pin === tile.id
                ? () => onPin(pin === tile.id ? null : tile.id)
                : undefined
            }
            place={place}
          />
        ))}
      {isMeasured && pages > 1 && (
        <div className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-2 text-sm">
          <IconButton
            icon="left"
            label="Previous page"
            className="size-11!"
            disabled={page === 0}
            onClick={() => onPage(page - 1)}
          />
          <p aria-live="polite" className="tabular-nums">
            {`Page ${page + 1} of ${pages}`}
          </p>
          <IconButton
            icon="right"
            label="Next page"
            className="size-11!"
            disabled={page === pages - 1}
            onClick={() => onPage(page + 1)}
          />
        </div>
      )}
      <div className="pointer-events-none absolute inset-x-0 top-3 z-10 flex flex-col items-center gap-2 px-4">
        {children}
        {(speaking.length > 0 || raised.length > 0) && (
          <p className="flex max-w-full gap-3 rounded-full bg-black/60 px-3 py-1 text-sm text-white">
            {speaking.length > 0 && (
              <span className="truncate">{`Speaking: ${namesOf(speaking)}`}</span>
            )}
            {raised.length > 0 && (
              <span className="truncate">{`Hand raised: ${namesOf(raised)}`}</span>
            )}
          </p>
        )}
      </div>
    </>
  );
}
