import { useVoiceOptions } from "../../lib/call/voice-options.js";
import { useEffect, useRef, type CSSProperties } from "react";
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

export function VideoTile({
  person,
  source = "camera",
  handRaised,
  pinned,
  onPin,
  style,
  className = "",
}: {
  person: Person;
  source?: "camera" | "screen";
  handRaised: boolean;
  pinned: boolean;
  onPin?: () => void;
  style?: CSSProperties;
  className?: string;
}) {
  const { mirror } = useVoiceOptions();
  const track = source === "screen" ? person.screen : person.camera;
  const name = person.isLocal ? "You" : person.name;
  const label = source === "screen" ? `${name}: shared screen` : name;
  return (
    <figure
      style={style}
      className={`group relative m-0 overflow-hidden rounded-2xl bg-(--cal-raised) ${className}`}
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
        <div className="absolute inset-0 grid place-items-center">
          <Avatar
            id={person.id}
            name={person.name}
            className="size-[clamp(3rem,24%,7rem)] text-[clamp(1.1rem,3vw,2.5rem)]"
          />
        </div>
      )}
      {person.speaking && source === "camera" && (
        <span className="absolute inset-0 rounded-2xl shadow-[inset_0_0_0_3px_var(--cal-accent)]" />
      )}
      <figcaption className="absolute bottom-2.5 left-2.5 flex max-w-[calc(100%-1.25rem)] items-center gap-1.5 rounded-lg bg-black/60 px-2 py-1 text-sm text-white">
        {source === "camera" && !person.micOn && (
          <Icon name="micOff" className="text-base" />
        )}
        <span className="truncate">{label}</span>
        {person.isGuest && !person.isLocal && source === "camera" && (
          <GuestMark className="bg-white/25 text-white" />
        )}
        {person.weakConnection && (
          <Icon name="signal" className="text-base opacity-70" />
        )}
      </figcaption>
      {handRaised && source === "camera" && (
        <span
          title="Hand raised"
          className="absolute top-2.5 left-2.5 grid size-9 place-items-center rounded-full bg-[#f4d07c] text-xl text-[#3a2700]"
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
