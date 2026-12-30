import { useVoiceOptions } from "../../lib/call/voice-options.js";
import { useCallback, useEffect, useRef } from "react";
import type { Corner, Placed, Size } from "../../lib/call/call-layout.js";
import { usePictureSize } from "../../lib/call/pair-view.js";
import type { Person, VideoTrack } from "../../lib/livekit.js";
import { Icon } from "../icons.js";
import { Avatar, GuestMark } from "../ui.js";
import { SmallPictureButton } from "./PairMenu.js";

export function Video({
  track,
  className = "",
  onSize,
}: {
  track: Pick<VideoTrack, "attach" | "detach">;
  className?: string;
  /** Told how large the picture is that comes in. */
  onSize?: (size: Size | null) => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    track.attach(element);
    return () => {
      track.detach(element);
    };
  }, [track]);
  const size = usePictureSize(ref);
  useEffect(() => onSize?.(size), [onSize, size]);
  return <video ref={ref} autoPlay playsInline muted className={className} />;
}

/** Lower than this, the name would stand in front of the picture. */
const LOW = 90;

/** One of two who see each other. */
export type InPair = {
  /** The small picture over the other one, which can be moved. */
  small: boolean;
  /** All of the picture shows, with dark sides. */
  whole: boolean;
  /** Their name is out of the way while nobody does anything. */
  named: boolean;
  corner: Corner;
  onCorner: (corner: Corner) => void;
  onSwap: () => void;
};

export function VideoTile({
  person,
  source = "camera",
  handRaised,
  pinned,
  onPin,
  place,
  onSize,
  pair,
}: {
  person: Person;
  source?: "camera" | "screen";
  handRaised: boolean;
  pinned: boolean;
  onPin?: () => void;
  /** Where it stands on the stage. */
  place: Omit<Placed<unknown>, "tile" | "large">;
  /** Told how large their picture is that comes in, by the id of its tile. */
  onSize?: (id: string, size: Size | null) => void;
  pair?: InPair;
}) {
  const { mirror } = useVoiceOptions();
  const track = source === "screen" ? person.screen : person.camera;
  const tileId = `${person.id}:${source}`;
  const tellSize = useCallback(
    (size: Size | null) => onSize?.(tileId, size),
    [onSize, tileId],
  );
  const name = person.isLocal ? "You" : person.name;
  const label = source === "screen" ? `${name}: shared screen` : name;
  const isLow = place.height < LOW;
  const avatar = Math.min(
    Math.max(28, Math.min(112, place.height * 0.4)),
    isLow ? place.height - 28 : Infinity,
  );
  const guestMark = person.isGuest &&
    !person.isLocal &&
    source === "camera" && (
      <GuestMark
        className={`bg-white/25 text-white ${isLow ? "absolute top-1.5 right-1.5" : ""}`}
      />
    );
  // In a tile this narrow the mark would lie on the initials.
  const isBesideMark = isLow && !!guestMark && place.width < 150;
  return (
    <figure
      style={place}
      data-small-picture={pair?.small || undefined}
      className={`group absolute m-0 overflow-hidden bg-(--cal-raised) transition-[left,top,width,height,translate] duration-200 ease-out motion-reduce:transition-none! ${
        !pair
          ? "rounded-2xl"
          : pair.small
            ? "z-10 rounded-xl shadow-[0_4px_20px_rgb(0_0_0/0.5)] outline-1 -outline-offset-1 outline-white/25"
            : ""
      }`}
    >
      {track ? (
        <Video
          track={track}
          onSize={tellSize}
          className={`absolute inset-0 size-full ${source === "screen" || pair?.whole ? "bg-black object-contain" : "object-cover object-[50%_30%]"} ${
            person.isLocal &&
            source === "camera" &&
            mirror &&
            track.mediaStreamTrack.getSettings().facingMode !== "environment"
              ? "-scale-x-100"
              : ""
          }`}
        />
      ) : (
        <div
          className={`absolute inset-0 grid place-items-center ${isLow ? "pb-6.5" : ""} ${isBesideMark ? "pr-11" : ""}`}
          style={{ fontSize: avatar / 2.8 }}
        >
          <Avatar id={person.id} name={person.name} className="size-[2.8em]" />
        </div>
      )}
      {person.speaking && source === "camera" && (!pair || pair.small) && (
        <span className="absolute inset-0 rounded-[inherit] shadow-[inset_0_0_0_3px_var(--cal-accent)]" />
      )}
      {isLow && !pair && guestMark}
      <figcaption
        className={`absolute flex items-center bg-black/60 text-white ${
          !pair
            ? `rounded-lg ${isLow ? "bottom-1.5 left-1.5 max-w-[calc(100%-0.75rem)] gap-1 px-1.5 text-xs leading-5" : "bottom-2.5 left-2.5 max-w-[calc(100%-1.25rem)] gap-1.5 px-2 py-1 text-sm"}`
            : pair.small
              ? `bottom-1.5 left-1.5 rounded-full p-1 ${person.micOn ? "sr-only" : ""}`
              : // The menu is on the other side.
                `top-4 left-3 max-w-[max(4.5rem,calc(100%-14rem))] gap-1.5 rounded-full px-3 py-1 text-sm transition-opacity duration-200 max-sm:top-3! ${pair.named || !person.micOn ? "" : "opacity-0"}`
        }`}
      >
        {source === "camera" && !person.micOn && (
          <Icon name="micOff" className={isLow ? "text-sm" : "text-base"} />
        )}
        <span className={pair?.small ? "sr-only" : "truncate"}>{label}</span>
        {!isLow && !pair?.small && guestMark}
        {person.weakConnection && (
          <Icon name="signal" className="text-base opacity-70" />
        )}
      </figcaption>
      {handRaised && source === "camera" && (
        <span
          title="Hand raised"
          className={`absolute grid place-items-center rounded-full bg-[#f4d07c] text-[#3a2700] ${isLow || pair?.small ? "top-1.5 left-1.5 size-6 text-base" : pair ? "top-15 left-3 size-9 text-xl" : "top-2.5 left-2.5 size-9 text-xl"}`}
        >
          <Icon name="hand" />
        </span>
      )}
      {pair?.small && (
        <SmallPictureButton
          name={person.isLocal ? "your picture" : person.name}
          corner={pair.corner}
          onCorner={pair.onCorner}
          onSwap={pair.onSwap}
        />
      )}
      {onPin && !pair && (
        <button
          type="button"
          aria-label={pinned ? `Unpin ${label}` : `Pin ${label}`}
          title={pinned ? "Unpin" : "Pin"}
          aria-pressed={pinned}
          onClick={onPin}
          className="absolute top-2.5 right-2.5 grid size-9 place-items-center rounded-full bg-black/60 text-lg text-white opacity-0 transition-opacity group-hover:opacity-100! focus-visible:opacity-100! aria-pressed:opacity-100!"
        >
          <Icon name="pinned" />
        </button>
      )}
    </figure>
  );
}
