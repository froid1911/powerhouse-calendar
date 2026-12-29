/** One's own picture before a call, with its switches and devices. */
import { useState } from "react";
import type { Device } from "../../lib/call/call-devices.js";
import { useVoiceOptions, voiceOptions } from "../../lib/call/voice-options.js";
import { Avatar, Select } from "../ui.js";
import { CallSettings, type useCameraPreview } from "./CallSettings.js";
import { RoundButton } from "./RoundButton.js";
import { Video } from "./VideoTile.js";

export function CameraCheck({
  id,
  name,
  live,
  joining,
  preview,
  devices,
  pictureClass = "",
  devicesClass = "",
}: {
  id: string;
  name: string;
  /** Calls are set up. */
  live: boolean;
  joining: boolean;
  preview: ReturnType<typeof useCameraPreview>;
  devices: readonly Device[];
  pictureClass?: string;
  devicesClass?: string;
}) {
  const [settings, showSettings] = useState(false);
  const {
    joinMic: micOn,
    joinCamera: cameraOn,
    microphone,
    camera,
    mirror,
  } = useVoiceOptions();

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
    <div>
      {/* Clipped and not hidden, so that a long text makes it higher. */}
      <div
        className={`relative grid aspect-video w-full place-items-center overflow-clip rounded-3xl bg-(--cal-raised) ${pictureClass}`.trimEnd()}
      >
        {preview.track ? (
          <Video
            track={preview.track}
            className={`absolute inset-0 size-full object-cover ${mirror && preview.track.getSourceTrackSettings().facingMode !== "environment" ? "-scale-x-100" : ""}`}
          />
        ) : (
          <div className="mt-3 mb-20 flex max-w-sm flex-col items-center gap-4 px-6 text-center text-sm text-(--cal-dim) max-md:gap-2!">
            <Avatar
              id={id}
              name={name}
              className="size-24 text-3xl max-md:size-11! max-md:text-base!"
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
      <div className={`mt-3 flex flex-wrap gap-2 ${devicesClass}`.trimEnd()}>
        {picker("audioinput", "Microphone", microphone, (microphone) =>
          voiceOptions.set({ microphone }),
        )}
        {picker("videoinput", "Camera", camera, (camera) =>
          voiceOptions.set({ camera }),
        )}
      </div>
    </div>
  );
}
