import { useState } from "react";
import type { CalendarRoom } from "../../lib/api.js";
import { waitingIn } from "../../lib/guests.js";

import { useVoiceOptions } from "../../lib/call/voice-options.js";
import { CameraCheck } from "./CameraCheck.js";
import { useDevices, useCameraPreview } from "./CallSettings.js";
import { Avatar, Button, Field, Input, Notice } from "../ui.js";

export type JoinChoice = {
  name: string;
  micOn: boolean;
  cameraOn: boolean;
};
/** The reader checks their camera and sees who is there before they join. */
export function Lobby({
  room,
  myId,
  defaultName,
  needsName,
  live,
  joining,
  waiting,
  error,
  onJoin,
}: {
  room: CalendarRoom;
  myId: string;
  defaultName: string;
  /** People outside the calendar say who they are. */
  needsName: boolean;
  live: boolean;
  joining: boolean;
  /** What is said while another try follows, or null. */
  waiting: string | null;
  error: string | null;
  onJoin: (choice: JoinChoice) => void;
}) {
  const [name, setName] = useState(defaultName);
  const { joinMic: micOn, joinCamera: cameraOn } = useVoiceOptions();
  const { devices, refresh } = useDevices();
  const preview = useCameraPreview(live && cameraOn && !joining, refresh);
  const others = room.members.filter((member) => member.id !== myId);
  const presence =
    others.length === 0
      ? "Nobody is here yet."
      : `${others
          .slice(0, 3)
          .map((member) => member.name)
          .join(
            ", ",
          )}${others.length > 3 ? ` and ${others.length - 3} more` : ""} ${
          others.length === 1 ? "is" : "are"
        } here.`;

  const knocking = waitingIn(room).map(({ name }) => name);
  const knocks =
    knocking.length === 0
      ? null
      : knocking.length < 3
        ? `${knocking.join(" and ")} ${knocking.length === 1 ? "is" : "are"} waiting to be let in.`
        : `${knocking.length} people are waiting to be let in.`;

  return (
    <div className="m-auto grid w-full max-w-5xl items-center gap-x-14 gap-y-8 p-4 md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]!">
      <CameraCheck
        id={myId}
        name={name || "Guest"}
        live={live}
        joining={joining}
        preview={preview}
        devices={devices}
      />
      <form
        className="space-y-5 text-center md:text-left!"
        onSubmit={(event) => {
          event.preventDefault();
          onJoin({
            name: name.trim(),
            micOn,
            cameraOn: cameraOn && !preview.error,
          });
        }}
      >
        <div>
          <h1 className="text-3xl leading-tight font-medium [overflow-wrap:anywhere]">
            {room.title}
          </h1>
          <div className="mt-4 flex items-center gap-3 max-md:justify-center">
            {others.length > 0 && (
              <span className="flex -space-x-2">
                {others.slice(0, 4).map((member) => (
                  <Avatar
                    key={member.id}
                    id={member.id}
                    name={member.name}
                    className="size-9 text-xs ring-2 ring-(--cal-canvas)"
                  />
                ))}
              </span>
            )}
            <p className="text-sm text-(--cal-dim)">{presence}</p>
          </div>
          <p
            role="status"
            className="mt-2 text-sm font-medium [overflow-wrap:anywhere]"
          >
            {knocks}
          </p>
        </div>
        {needsName && (
          <Field label="Your name">
            <Input
              required
              maxLength={80}
              value={name}
              onChange={(change) => setName(change.target.value)}
            />
          </Field>
        )}
        {error && <Notice>{error}</Notice>}
        {waiting && (
          <p role="status" className="text-sm text-(--cal-dim)">
            {waiting}
          </p>
        )}
        {live ? (
          <Button
            type="submit"
            variant="primary"
            className="h-12 px-8 text-base"
            disabled={joining}
          >
            {joining ? "Joining…" : "Join now"}
          </Button>
        ) : (
          <Notice>
            Video calls aren't set up on this Switchboard. Whoever runs it needs
            to connect a LiveKit server.
          </Notice>
        )}
      </form>
    </div>
  );
}
