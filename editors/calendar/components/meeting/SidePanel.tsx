import { Toggle } from "./Toggle.js";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Person } from "../../lib/livekit.js";
import { waitingIn } from "../../lib/guests.js";
import type {
  CallActions,
  RoomInCall,
  TeamActions,
} from "../../lib/meeting-host.js";
import { formatTime } from "../../lib/schedule.js";
import { isGuest, withoutMark } from "../../../../lib/call-guests.js";
import { GuestLink } from "../GuestLink.js";
import { Icon } from "../icons.js";
import { Avatar, Button, GuestMark, IconButton, Input, Notice } from "../ui.js";
import { WaitingList } from "./Waiting.js";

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
  does,
  team,
  onClose,
}: {
  panel: Panel;
  room: RoomInCall;
  people: Person[];
  myId: string;
  isHost: boolean;
  does: CallActions;
  /** Null on a guest's page. */
  team: TeamActions | null;
  onClose: () => void;
}) {
  const waiting = team ? waitingIn(room) : [];
  return (
    <aside
      aria-label={TITLES[panel]}
      tabIndex={-1}
      data-focus-home=""
      className="cal-pop outline-none! flex w-full shrink-0 flex-col rounded-2xl bg-(--cal-surface) max-md:absolute max-md:inset-3 max-md:z-20 max-md:w-auto! md:w-88!"
    >
      <header className="flex items-center justify-between py-3 pr-3 pl-5">
        <h2 className="text-lg font-medium">{TITLES[panel]}</h2>
        <IconButton icon="close" label="Close panel" onClick={onClose} />
      </header>
      {panel === "chat" && (
        <Chat room={room} myId={myId} does={does} isTeam={team !== null} />
      )}
      {panel === "people" && (
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
          {team && <WaitingList waiting={waiting} onAnswer={team.answer} />}
          {waiting.length > 0 && (
            <h3 className="px-2 pb-1 text-xs font-medium text-(--cal-dim)">
              In the call
            </h3>
          )}
          <ul>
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
                  <span className="flex items-center gap-2">
                    <span className="truncate">
                      {person.name}
                      {person.isLocal && " (you)"}
                    </span>
                    {person.isGuest && <GuestMark />}
                  </span>
                  {room.guests.some(
                    ({ id, sameName }) => id === person.id && sameName,
                  ) && (
                    <span className="block text-xs text-[#f4d07c]">
                      A member has this name too
                    </span>
                  )}
                  {person.id === room.hostId && (
                    <span className="block text-xs text-(--cal-dim)">Host</span>
                  )}
                </span>
                {room.raisedHands.includes(person.id) &&
                  (team && isHost && !person.isLocal ? (
                    <IconButton
                      icon="hand"
                      label={`Lower ${person.name}'s hand`}
                      className="text-[#f4d07c]"
                      onClick={() => team.lowerHand(person.id)}
                    />
                  ) : (
                    <Icon name="hand" className="text-xl text-[#f4d07c]" />
                  ))}
                <Icon
                  name={person.micOn ? "mic" : "micOff"}
                  className="text-lg text-(--cal-dim)"
                />
                {team && isHost && !person.isLocal && (
                  <IconButton
                    icon="close"
                    label={`Remove ${person.name} from the call`}
                    className="size-8 text-sm"
                    onClick={() => team.remove(person.id)}
                  />
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {panel === "info" && team && (
        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 pb-5 text-sm">
          <div>
            <h3 className="font-medium">For the team</h3>
            <p className="mt-2 mb-2 truncate text-(--cal-dim) select-all">
              {team.link}
            </p>
            <Button icon="copy" onClick={team.copyLink}>
              Copy team link
            </Button>
            <p className="mt-1.5 text-xs text-(--cal-dim)">
              For people who can open this calendar.
            </p>
          </div>
          {team.guestLink && (
            <div>
              <h3 className="mb-2 font-medium">For guests</h3>
              {room.allowGuests ? (
                <GuestLink controls={team.guestLink} me={myId} isShown />
              ) : (
                <p className="text-(--cal-dim)">
                  Guests are switched off for this meeting.
                </p>
              )}
            </div>
          )}
          {isHost && (
            <div className="space-y-3">
              <p className="font-medium">Host controls</p>
              <Toggle
                label="Lock the meeting"
                hint="Nobody else can join."
                checked={room.locked}
                onChange={team.lock}
              />
              <Toggle
                label="Let guests in"
                hint="They ask to join with the guest link. Switching this off sends them all away."
                checked={room.allowGuests}
                onChange={team.allowGuests}
              />
            </div>
          )}
        </div>
      )}
    </aside>
  );
}

function Chat({
  room,
  myId,
  does,
  isTeam,
}: {
  room: RoomInCall;
  myId: string;
  does: CallActions;
  isTeam: boolean;
}) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [room.chat.length]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!text.trim() || sending) return;
    setSending(true);
    const why = await does.sendChat(text.trim());
    setProblem(why);
    if (!why) setText("");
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
            {isTeam
              ? "Messages stay with this meeting, so people who join later can read them."
              : "Everybody in the call can read what you write here."}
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
                <p className="mb-0.5 flex items-center gap-2">
                  <span className="min-w-0 font-medium [overflow-wrap:anywhere]">
                    {line.authorId === myId
                      ? "You"
                      : isGuest(line.authorId)
                        ? withoutMark(line.authorName)
                        : line.authorName}
                  </span>
                  {isGuest(line.authorId) && line.authorId !== myId && (
                    <GuestMark />
                  )}
                  <span className="shrink-0 text-xs text-(--cal-dim)">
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
      {problem && (
        <div className="px-3">
          <Notice>{problem}</Notice>
        </div>
      )}
      <form onSubmit={(event) => void submit(event)} className="flex gap-2 p-3">
        <Input
          autoFocus
          aria-label="Message to everyone"
          placeholder="Message to everyone"
          maxLength={does.longest}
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
