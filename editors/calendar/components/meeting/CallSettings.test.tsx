import { Lobby } from "./Lobby.js";
import { renderToString } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { CallSettings } from "./CallSettings.js";
import {
  voiceOptions,
  createVoiceOptions,
} from "../../lib/call/voice-options.js";
vi.mock("../../lib/call/voice-options.js", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("../../lib/call/voice-options.js")>();
  const voiceOptions = original.createVoiceOptions(false);
  return { ...original, voiceOptions, useVoiceOptions: voiceOptions.get };
});
it("shows six call pages, with icon tabs on phones and stored microphone choices", () => {
  const render = () => renderToString(<CallSettings onClose={() => {}} />);
  const html = render();
  for (const name of [
    "Microphone",
    "Speaker",
    "Camera",
    "Background",
    "Layout",
    "General",
  ])
    expect(html).toContain('aria-label="' + name + '"');
  expect(html).toContain("max-md:hidden!");
  expect(html).toContain("Allow the microphone");
  expect(html).toContain("overflow-y-auto");
  let saved = "";
  const storage = {
    getItem: () => saved,
    setItem: (key: string, value: string) => {
      expect(key).toBe("calendar:call-options");
      saved = value;
    },
  };
  const choices = {
    microphone: "usb",
    joinMic: true,
    joinCamera: false,
    quality: "480",
    mirror: false,
    background: "blur-light",
    echo: false,
  } as const;
  createVoiceOptions(false, storage).set(choices);
  const restored = createVoiceOptions(false, storage).get();
  expect(restored).toMatchObject(choices);
  voiceOptions.set(restored);
  expect(render()).toContain("Keep Default");
  expect(render().match(/checked=""/g)).toHaveLength(2);
  const lobby = renderToString(
    <Lobby
      room={{
        id: "a",
        title: "Meeting",
        eventId: null,
        hostId: null,
        startedAt: null,
        endedAt: null,
        locked: false,
        allowGuests: false,
        live: true,
        members: [],
        chat: [],
        raisedHands: [],
        callIds: [],
        guests: [],
      }}
      myId="me"
      defaultName="Me"
      needsName={false}
      live
      joining={false}
      waiting={null}
      error={null}
      onJoin={() => {}}
    />,
  );
  expect(lobby).toContain('aria-label="Call settings"');
  expect(lobby).toContain('aria-label="Turn off microphone"');
  expect(lobby).toContain('aria-label="Turn on camera"');
});
