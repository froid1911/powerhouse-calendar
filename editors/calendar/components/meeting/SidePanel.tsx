import { useEffect, useRef, useState, type FormEvent } from "react";
import type { CalendarRoom } from "../../lib/api.js";
import type { Person } from "../../lib/livekit.js";
import { formatTime } from "../../lib/schedule.js";
import { Icon } from "../icons.js";
import { Avatar, Button, IconButton, Input } from "../ui.js";

export type Panel = "people" | "chat" | "info";

const TITLES: Record<Panel, string> = {
  people: "People",
  chat: "Messages",
  info: "Meeting details",
};

export function SidePanel({
  panel,
  room,
  people,
  myId,
  isHost,
  link,
  onClose,
  onSend,
  onCopy,
  onRemove,
  onLowerHand,
  onLock,
  onAllowGuests,
}: {
  panel: Panel;
  room: CalendarRoom;
  people: Person[];
  myId: string;
  isHost: boolean;
  link: string;
  onClose: () => void;
  onSend: (text: string) => Promise<boolean>;
  onCopy: () => void;
  onRemove: (id: string) => void;
  onLowerHand: (id: string) => void;
  onLock: (locked: boolean) => void;
  onAllowGuests: (allowed: boolean) => void;
}) {
  return (
    <aside
      aria-label={TITLES[panel]}
      className="cal-pop flex w-full shrink-0 flex-col rounded-2xl bg-(--cal-surface) max-md:absolute max-md:inset-3 max-md:z-20 max-md:w-auto md:w-88"
    >
      <header className="flex items-center justify-between py-3 pr-3 pl-5">
        <h2 className="text-lg font-medium">{TITLES[panel]}</h2>
        <IconButton icon="close" label="Close panel" onClick={onClose} />
      </header>
      {panel === "chat" && <Chat room={room} myId={myId} onSend={onSend} />}
      {panel === "people" && (
        <ul className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
          {people.map((person) => (
            <li
              key={person.id}
              className="flex items-center gap-3 rounded-xl px-2 py-2 text-sm"
            >
              <Avatar
                id={person.id}
                name={person.name}
                className="size-9 text-xs"
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate">
                  {person.name}
                  {person.isLocal && " (you)"}
                </span>
                {person.id === room.hostId && (
                  <span className="block text-xs text-(--cal-dim)">Host</span>
                )}
              </span>
              {room.raisedHands.includes(person.id) &&
                (isHost && !person.isLocal ? (
                  <IconButton
                    icon="hand"
                    label={`Lower ${person.name}'s hand`}
                    className="text-[#f4d07c]"
                    onClick={() => onLowerHand(person.id)}
                  />
                ) : (
                  <Icon name="hand" className="text-xl text-[#f4d07c]" />
                ))}
              <Icon
                name={person.micOn ? "mic" : "micOff"}
                className="text-lg text-(--cal-dim)"
              />
              {isHost && !person.isLocal && (
                <IconButton
                  icon="close"
                  label={`Remove ${person.name} from the call`}
                  className="size-8 text-sm"
                  onClick={() => onRemove(person.id)}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {panel === "info" && (
        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 pb-5 text-sm">
          <div>
            <p className="font-medium">Joining link</p>
            <p className="mt-1 [overflow-wrap:anywhere] text-(--cal-dim)">
              {link}
            </p>
            <Button icon="copy" className="mt-3" onClick={onCopy}>
              Copy link
            </Button>
          </div>
          {isHost && (
            <div className="space-y-3">
              <p className="font-medium">Host controls</p>
              <Toggle
                label="Lock the meeting"
                hint="Nobody else can join."
                checked={room.locked}
                onChange={onLock}
              />
              <Toggle
                label="Let guests in"
                hint="People outside the calendar can join with the link."
                checked={room.allowGuests}
                onChange={onAllowGuests}
              />
            </div>
          )}
        </div>
      )}
    </aside>
  );
}

function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-4">
      <span className="flex-1">
        {label}
        <span className="block text-xs text-(--cal-dim)">{hint}</span>
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(change) => onChange(change.target.checked)}
        className="relative h-6 w-11 shrink-0 cursor-pointer appearance-none rounded-full bg-(--cal-hover) transition before:absolute before:top-1 before:left-1 before:size-4 before:rounded-full before:bg-(--cal-ink) before:transition checked:bg-(--cal-accent) checked:before:translate-x-5 checked:before:bg-(--cal-on-accent)"
      />
    </label>
  );
}

function Chat({
  room,
  myId,
  onSend,
}: {
  room: CalendarRoom;
  myId: string;
  onSend: (text: string) => Promise<boolean>;
}) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [room.chat.length]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!text.trim() || sending) return;
    setSending(true);
    if (await onSend(text.trim())) setText("");
    setSending(false);
  }

  return (
    <>
      <div
        className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-3 text-sm"
        aria-live="polite"
      >
        {room.chat.length === 0 && (
          <p className="pt-4 text-(--cal-dim)">
            Messages stay with this meeting, so people who join later can read
            them.
          </p>
        )}
        {room.chat.map((line, index) => {
          const before = room.chat[index - 1];
          const follows =
            before?.authorId === line.authorId &&
            Date.parse(line.at) - Date.parse(before.at) < 120_000;
          return (
            <div key={line.id} className={follows ? "!mt-1" : ""}>
              {!follows && (
                <p className="mb-0.5">
                  <span className="font-medium">
                    {line.authorId === myId ? "You" : line.authorName}
                  </span>{" "}
                  <span className="text-xs text-(--cal-dim)">
                    {formatTime(new Date(line.at))}
                  </span>
                </p>
              )}
              <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
                {line.text}
              </p>
            </div>
          );
        })}
        <div ref={end} />
      </div>
      <form onSubmit={(event) => void submit(event)} className="flex gap-2 p-3">
        <Input
          autoFocus
          aria-label="Message to everyone"
          placeholder="Message to everyone"
          maxLength={2000}
          value={text}
          onChange={(change) => setText(change.target.value)}
          className="!rounded-full !bg-(--cal-raised) px-4"
        />
        <IconButton
          type="submit"
          icon="send"
          label="Send message"
          disabled={!text.trim() || sending}
        />
      </form>
    </>
  );
}
