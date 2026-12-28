import { useState } from "react";
import type { CalendarRoom } from "../../lib/api.js";

import { useVoiceOptions, voiceOptions } from "../../lib/call/voice-options.js";
import { CallSettings, useDevices, useCameraPreview } from "./CallSettings.js";
import { Avatar, Button, Field, Input, Notice, Select } from "../ui.js";
import { RoundButton } from "./RoundButton.js";
import { Video } from "./VideoTile.js";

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
  const [settings, showSettings] = useState(false);
  const {
    joinMic: micOn,
    joinCamera: cameraOn,
    microphone,
    camera,
    mirror,
  } = useVoiceOptions();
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

  const picker = (
    kind: "audioinput" | "videoinput",
    label: string,
    value: string,
    set: (id: string) => void,
  ) => {
    const options = devices.filter(
      (device) =>
        device.kind === kind &&
        device.deviceId &&
        device.deviceId !== "default",
    );
    return (
      options.length > 0 && (
        <Select
          aria-label={label}
          className="w-auto! min-h-11 max-w-56 flex-1"
          value={options.some((o) => o.deviceId === value) ? value : ""}
          onChange={(change) => set(change.target.value)}
        >
          <option value="">{`Default ${label.toLowerCase()}`}</option>
          {options.map((device, i) => (
            <option key={device.deviceId} value={device.deviceId}>
              {device.label || `${label} ${i + 1}`}
            </option>
          ))}
        </Select>
      )
    );
  };

  return (
    <div className="m-auto grid w-full max-w-5xl items-center gap-x-14 gap-y-8 p-4 md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]!">
      <div>
        <div className="relative grid aspect-video w-full place-items-center overflow-hidden rounded-3xl bg-(--cal-raised)">
          {preview.track ? (
            <Video
              track={preview.track}
              className={`absolute inset-0 size-full object-cover ${mirror && preview.track.getSourceTrackSettings().facingMode !== "environment" ? "-scale-x-100" : ""}`}
            />
          ) : (
            <div className="mb-10 flex max-w-sm flex-col items-center gap-4 px-6 text-center text-sm text-(--cal-dim)">
              <Avatar
                id={myId}
                name={name || "Guest"}
                className="size-24 text-3xl"
              />
              {/* The preview gives the camera to the call, which starts it. */}
              {!joining &&
                (preview.error ??
                  (cameraOn && live
                    ? "Your camera is starting…"
                    : "Your camera is off"))}
            </div>
          )}
          <div className="absolute inset-x-0 bottom-5 flex justify-center gap-3">
            <RoundButton
              icon={micOn ? "mic" : "micOff"}
              label={micOn ? "Turn off microphone" : "Turn on microphone"}
              disabled={joining}
              off={!micOn}
              onClick={() => voiceOptions.set({ joinMic: !micOn })}
            />
            <RoundButton
              icon={cameraOn ? "video" : "videoOff"}
              label={cameraOn ? "Turn off camera" : "Turn on camera"}
              disabled={joining}
              off={!cameraOn}
              onClick={() => voiceOptions.set({ joinCamera: !cameraOn })}
            />
            <RoundButton
              icon="gear"
              label="Call settings"
              disabled={joining}
              onClick={() => showSettings(true)}
            />
          </div>
        </div>
        {settings && (
          <CallSettings
            lobby={cameraOn ? preview : undefined}
            onClose={() => showSettings(false)}
          />
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {picker("audioinput", "Microphone", microphone, (microphone) =>
            voiceOptions.set({ microphone }),
          )}
          {picker("videoinput", "Camera", camera, (camera) =>
            voiceOptions.set({ camera }),
          )}
        </div>
      </div>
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
