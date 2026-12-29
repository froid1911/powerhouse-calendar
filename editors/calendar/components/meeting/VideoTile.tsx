import { useVoiceOptions } from "../../lib/call/voice-options.js";
import { useEffect, useRef } from "react";
import type { Placed } from "../../lib/call/call-layout.js";
import type { Person, VideoTrack } from "../../lib/livekit.js";
import { Icon } from "../icons.js";
import { Avatar, GuestMark } from "../ui.js";

export function Video({
  track,
  className = "",
}: {
  track: Pick<VideoTrack, "attach" | "detach">;
  className?: string;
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
  return <video ref={ref} autoPlay playsInline muted className={className} />;
}

/** Lower than this, the name would stand in front of the picture. */
const LOW = 90;

export function VideoTile({
  person,
  source = "camera",
  handRaised,
  pinned,
  onPin,
  place,
}: {
  person: Person;
  source?: "camera" | "screen";
  handRaised: boolean;
  pinned: boolean;
  onPin?: () => void;
  /** Where it stands on the stage. */
  place: Omit<Placed<unknown>, "tile" | "large">;
}) {
  const { mirror } = useVoiceOptions();
  const track = source === "screen" ? person.screen : person.camera;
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
      className="group absolute m-0 overflow-hidden rounded-2xl bg-(--cal-raised) transition-[left,top,width,height] duration-200 ease-out motion-reduce:transition-none!"
    >
      {track ? (
        <Video
          track={track}
          className={`absolute inset-0 size-full ${source === "screen" ? "bg-black object-contain" : "object-cover"} ${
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
      {person.speaking && source === "camera" && (
        <span className="absolute inset-0 rounded-2xl shadow-[inset_0_0_0_3px_var(--cal-accent)]" />
      )}
      {isLow && guestMark}
      <figcaption
        className={`absolute flex items-center rounded-lg bg-black/60 text-white ${isLow ? "bottom-1.5 left-1.5 max-w-[calc(100%-0.75rem)] gap-1 px-1.5 text-xs leading-5" : "bottom-2.5 left-2.5 max-w-[calc(100%-1.25rem)] gap-1.5 px-2 py-1 text-sm"}`}
      >
        {source === "camera" && !person.micOn && (
          <Icon name="micOff" className={isLow ? "text-sm" : "text-base"} />
        )}
        <span className="truncate">{label}</span>
        {!isLow && guestMark}
        {person.weakConnection && (
          <Icon name="signal" className="text-base opacity-70" />
        )}
      </figcaption>
      {handRaised && source === "camera" && (
        <span
          title="Hand raised"
          className={`absolute grid place-items-center rounded-full bg-[#f4d07c] text-[#3a2700] ${isLow ? "top-1.5 left-1.5 size-6 text-base" : "top-2.5 left-2.5 size-9 text-xl"}`}
        >
          <Icon name="hand" />
        </span>
      )}
      {onPin && (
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
