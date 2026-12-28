import { useLayoutEffect, useState, type ReactNode } from "react";
import type { CalendarSnapshot, Response } from "../lib/api.js";
import {
  callLink,
  downloadIcs,
  isPast,
  mailtoLink,
  outsideGuests,
} from "../lib/invite.js";
import { messageOf } from "../lib/page.js";
import { useGuestLink, type GuestLinkApi } from "../lib/use-guest-link.js";
import { entryWhen, REPEAT_LABELS, type Entry } from "../lib/schedule.js";
import { GuestLink } from "./GuestLink.js";
import { Icon, type IconName } from "./icons.js";
import { Avatar, Button, IconButton, useDismiss } from "./ui.js";

const WIDTH = 416;
const GAP = 8;

const ANSWERS: Array<{ value: Response; label: string }> = [
  { value: "YES", label: "Yes" },
  { value: "NO", label: "No" },
  { value: "MAYBE", label: "Maybe" },
];

const ANSWER_TEXT: Record<Response, string> = {
  YES: "Coming",
  NO: "Not coming",
  MAYBE: "Maybe",
};

function Line({ icon, children }: { icon: IconName; children: ReactNode }) {
  return (
    <div className="flex gap-4 text-sm">
      <Icon name={icon} className="mt-px text-xl text-(--cal-dim)" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

function summary(entry: Entry): string {
  const answers = entry.event.attendees.map((attendee) => attendee.response);
  const count = (response: Response | null) =>
    answers.filter((item) => item === response).length;
  return [
    [count("YES"), "yes"],
    [count("NO"), "no"],
    [count("MAYBE"), "maybe"],
    [count(null), "waiting"],
  ]
    .filter(([amount]) => amount)
    .map(([amount, label]) => `${amount} ${label}`)
    .join(", ");
}

/** The details of an event, next to where the reader clicked. */
export function EventCard({
  entry,
  anchor,
  snapshot,
  me,
  canEdit,
  canAnswer,
  guestApi,
  meetingLink,
  eventLink,
  onJoin,
  onEdit,
  onRemove,
  onAnswer,
  onCopy,
  notify,
  onClose,
}: {
  entry: Entry;
  anchor: DOMRect;
  snapshot: CalendarSnapshot;
  me: string;
  canEdit: boolean;
  canAnswer: boolean;
  /** Null for whoever may not invite guests to calls. */
  guestApi: GuestLinkApi | null;
  meetingLink: (roomId: string) => string;
  eventLink: (entry: Entry) => string;
  onJoin: () => void;
  onEdit: () => void;
  onRemove: () => Promise<boolean>;
  onAnswer: (response: Response) => void;
  onCopy: (text: string) => void;
  notify: (message: string, type?: "success" | "error" | "info") => void;
  onClose: () => void;
}) {
  const ref = useDismiss<HTMLDivElement>(onClose);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(
    null,
  );
  const [confirming, setConfirming] = useState(false);
  const { event } = entry;
  const link = callLink(event, meetingLink);
  const outside = outsideGuests(event);
  const guestRoom =
    guestApi && event.conference === "ROOM" && !isPast(event)
      ? event.roomId
      : null;
  const guestLink = useGuestLink(guestApi, guestRoom, notify);

  /** The team's link opens nothing for somebody without an account. */
  async function linkForGuests(): Promise<string | null> {
    if (event.conference !== "ROOM") return link;
    if (!guestApi || !guestRoom) return null;
    try {
      return (await guestApi.makeGuestLink(guestRoom)).url;
    } catch (cause) {
      notify(`There is no link to the call in it. ${messageOf(cause)}`, "info");
      return null;
    }
  }
  const mine = event.attendees.find((attendee) => attendee.id === me);
  const creator = snapshot.members.find(
    (member) => member.id === event.createdBy,
  );

  useLayoutEffect(() => {
    const card = ref.current;
    if (!card) return;
    const width = card.offsetWidth;
    const right = anchor.right + GAP;
    const left = anchor.left - GAP - width;
    const x =
      right + width < window.innerWidth ? right : left > 0 ? left : anchor.left;
    setPlace({
      left: Math.max(GAP, Math.min(x, window.innerWidth - width - GAP)),
      top: Math.max(
        GAP,
        Math.min(anchor.top, window.innerHeight - card.offsetHeight - GAP),
      ),
    });
    card.focus();
  }, [anchor, ref]);

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={event.title}
      tabIndex={-1}
      style={{
        width: WIDTH,
        visibility: place ? "visible" : "hidden",
        ...place,
      }}
      className="cal-pop fixed z-50 flex max-h-[85dvh] max-w-[calc(100vw-1rem)] flex-col rounded-3xl bg-(--cal-raised) shadow-(--cal-shadow) focus:outline-none"
    >
      <div className="flex justify-end gap-0.5 px-3 pt-3">
        {canEdit && (
          <IconButton icon="edit" label="Edit event" onClick={onEdit} />
        )}
        <IconButton
          icon="link"
          label="Copy a link to this event"
          onClick={() => onCopy(eventLink(entry))}
        />
        {outside.length > 0 && (
          <IconButton
            icon="mail"
            label="Email the guests"
            onClick={() =>
              void linkForGuests().then((url) =>
                window.open(mailtoLink(event, url), "_self"),
              )
            }
          />
        )}
        <IconButton
          icon="download"
          label="Download for another calendar"
          onClick={() => {
            // With people from outside, the file is for them.
            if (outside.length === 0) downloadIcs(event, link);
            else void linkForGuests().then((url) => downloadIcs(event, url));
          }}
        />
        {canEdit && (
          <IconButton
            icon="trash"
            label="Delete event"
            onClick={() => setConfirming(true)}
          />
        )}
        <IconButton icon="close" label="Close" onClick={onClose} />
      </div>
      <div className="min-h-0 space-y-4 overflow-y-auto px-5 pt-1 pb-5">
        <div className="flex gap-4" data-hue={event.color ?? ""}>
          <span className="mt-2 ml-0.5 size-4 shrink-0 rounded-md bg-(--hue)" />
          <div className="min-w-0">
            <h2 className="text-[1.375rem] leading-7 [overflow-wrap:anywhere]">
              {event.title}
            </h2>
            <p className="mt-1 text-sm text-(--cal-dim)">
              {entryWhen(entry)}
              {event.recurrence && (
                <span className="block">{REPEAT_LABELS[event.recurrence]}</span>
              )}
            </p>
          </div>
        </div>
        {confirming && (
          <div
            role="alert"
            className="rounded-2xl bg-(--cal-hover) p-4 text-sm"
          >
            <p>
              {event.recurrence
                ? "Delete this event and all its repeats for everyone?"
                : "Delete this event for everyone?"}
            </p>
            <div className="mt-3 flex gap-2">
              <Button
                variant="danger"
                className="h-9 border border-(--cal-line)"
                onClick={() => void onRemove()}
              >
                Delete event
              </Button>
              <Button className="h-9" onClick={() => setConfirming(false)}>
                Keep it
              </Button>
            </div>
          </div>
        )}
        {event.conference !== "NONE" && (
          <Line icon="video">
            <div className="flex items-center gap-1">
              <Button variant="primary" onClick={onJoin}>
                Join the call
              </Button>
              {link && (
                <IconButton
                  icon="copy"
                  label={
                    event.conference === "ROOM"
                      ? "Copy team link"
                      : "Copy the call's link"
                  }
                  onClick={() => onCopy(link)}
                />
              )}
            </div>
            {event.conference === "LINK" && event.conferenceUrl && (
              <p className="mt-1 truncate text-(--cal-dim)">
                {new URL(event.conferenceUrl).host}
              </p>
            )}
            {guestLink && (
              <div className="mt-3">
                <GuestLink controls={guestLink} me={me} />
              </div>
            )}
          </Line>
        )}
        {event.location && <Line icon="pin">{event.location}</Line>}
        {event.description && (
          <Line icon="text">
            <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
              {event.description}
            </p>
          </Line>
        )}
        {event.reminders[0] && (
          <Line icon="bell">
            {event.reminders[0].minutesBefore === 0
              ? "Reminder when it starts"
              : `Reminder ${event.reminders[0].minutesBefore} minutes before`}
          </Line>
        )}
        <Line icon="people">
          <p>
            {event.attendees.length === 1
              ? "1 guest"
              : `${event.attendees.length} guests`}
            <span className="block text-xs text-(--cal-dim)">
              {summary(entry)}
            </span>
          </p>
          <ul className="mt-2 space-y-1.5">
            {event.attendees.map((attendee) => (
              <li key={attendee.id} className="flex items-center gap-3">
                <Avatar
                  id={attendee.id}
                  name={attendee.name}
                  className="size-7 text-[11px]"
                />
                <span className="min-w-0 flex-1 truncate">
                  {attendee.name}
                  {attendee.id === me && " (you)"}
                </span>
                <span className="text-xs text-(--cal-dim)">
                  {attendee.response
                    ? ANSWER_TEXT[attendee.response]
                    : "No answer yet"}
                </span>
              </li>
            ))}
          </ul>
        </Line>
        {creator && (
          <Line icon="edit">
            Created by {creator.id === me ? "you" : creator.name}
          </Line>
        )}
      </div>
      {canAnswer && (
        <footer className="flex items-center gap-2 border-t border-(--cal-line) px-5 py-3 text-sm">
          <span className="mr-auto font-medium">Are you coming?</span>
          {ANSWERS.map((answer) => (
            <Button
              key={answer.value}
              variant={mine?.response === answer.value ? "soft" : "outline"}
              className="h-9 px-4"
              aria-pressed={mine?.response === answer.value}
              onClick={() => onAnswer(answer.value)}
            >
              {answer.label}
            </Button>
          ))}
        </footer>
      )}
    </div>
  );
}
