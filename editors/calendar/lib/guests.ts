/** People without an account, as the team's pages speak of them. */
import { ANSWER_LABELS } from "./answers.js";
import type { CalendarRoom, RoomGuest } from "./api.js";
import { voiceOptions } from "./call/voice-options.js";

export const waitingIn = (room: Pick<CalendarRoom, "guests">): RoomGuest[] =>
  room.guests.filter(({ state }) => state === "WAITING");

/** "Anna wants to join", or null when nobody does. */
export function knockText(waiting: readonly RoomGuest[]): string | null {
  if (waiting.length === 0) return null;
  return waiting.length === 1
    ? `${waiting[0].name} wants to join`
    : `${waiting.length} people are waiting`;
}

export const SAME_NAME = "A member has this name too. Check who it is.";

/** For whoever lets them in, or null when this browser has not answered. */
export function invitationText({
  answer,
  answeredAs,
}: RoomGuest): string | null {
  if (!answer) return null;
  const word = ANSWER_LABELS[answer].toLowerCase();
  const said = `Said ${word} to the invitation`;
  return answeredAs ? `${said} as ${answeredAs}` : said;
}

const heard = new Set<string>();

/** One short sound for whoever is new, on this page and in this call. */
export function ringFor(
  waiting: readonly RoomGuest[],
  ring: () => void = () => void knockSound(),
): void {
  const isNew = waiting.some(({ id }) => !heard.has(id));
  for (const { id } of waiting) heard.add(id);
  if (isNew) ring();
}

const NOTES = [
  { at: 0, hertz: 587 },
  { at: 0.13, hertz: 784 },
];
const LASTS = 0.5;

async function knockSound(): Promise<void> {
  try {
    const context: AudioContext & {
      setSinkId?: (id: string) => Promise<void>;
    } = new AudioContext();
    const { speaker } = voiceOptions.get();
    // Where the call is heard, too.
    if (speaker) await context.setSinkId?.(speaker).catch(() => undefined);
    const { currentTime: now } = context;
    for (const { at, hertz } of NOTES) {
      const [note, volume] = [context.createOscillator(), context.createGain()];
      note.frequency.value = hertz;
      volume.gain.setValueAtTime(0, now + at);
      volume.gain.linearRampToValueAtTime(0.12, now + at + 0.015);
      volume.gain.exponentialRampToValueAtTime(0.001, now + at + 0.32);
      note.connect(volume).connect(context.destination);
      note.start(now + at);
      note.stop(now + LASTS);
    }
    setTimeout(
      () => void context.close().catch(() => undefined),
      LASTS * 1000 + 200,
    );
  } catch {
    // The card says the same.
  }
}
