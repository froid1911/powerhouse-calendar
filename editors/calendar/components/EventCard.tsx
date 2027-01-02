import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useState,
  type ReactNode,
} from "react";
import type { CalendarSnapshot, Response } from "../lib/api.js";
import { ANSWER_LABELS, ANSWER_TEXT, countAnswers } from "../lib/answers.js";
import {
  callLink,
  downloadIcs,
  isPast,
  isWithinADay,
  mailtoLink,
  outsideGuests,
} from "../lib/invite.js";
import { plainError } from "../lib/plain-error.js";
import {
  useGuestAnswers,
  type GuestAnswersApi,
} from "../lib/use-guest-answers.js";
import { useGuestLink, type GuestLinkApi } from "../lib/use-guest-link.js";
import { eventHue } from "../lib/private/calendars.js";
import { entryWhen, REPEAT_LABELS, type Entry } from "../lib/schedule.js";
import { GuestAnswerLine } from "./GuestAnswerLine.js";
import { GuestLink } from "./GuestLink.js";
import { Icon, type IconName } from "./icons.js";
import { EventTitle, spokenTitle } from "./private/EventTitle.js";
import { Avatar, Button, IconButton, useDismiss } from "./ui.js";

const WIDTH = 416;
const GAP = 8;

const ANSWERS: readonly Response[] = ["YES", "NO", "MAYBE"];

function Line({ icon, children }: { icon: IconName; children: ReactNode }) {
  return (
    <div className="flex gap-4 text-sm">
      <Icon name={icon} className="mt-px text-xl text-(--cal-dim)" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** Whether a press is on the calendar's hours or days, beside their buttons. */
const isOnEmptyGrid = ({ target }: Event) =>
  target instanceof Element &&
  Boolean(target.closest("[data-grid]")) &&
  !target.closest("button");

/** Takes the click that ends the current press. */
function takeClick() {
  const take = (click: Event) => click.stopPropagation();
  window.addEventListener("click", take, { capture: true, once: true });
  // A press that was dragged away has none, and the next one keeps its own.
  window.addEventListener(
    "pointerdown",
    () => window.removeEventListener("click", take, true),
    { capture: true, once: true },
  );
}

/** The details of an event, next to where the reader clicked. */
export function EventCard({
  entry,
  anchor,
  whole = null,
  snapshot,
  me,
  canEdit,
  canAnswer,
  guestApi,
  answersApi,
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
  /** On a phone it has the whole screen, and moves out as it closes. */
  whole?: "open" | "leaving" | null;
  snapshot: CalendarSnapshot;
  me: string;
  canEdit: boolean;
  canAnswer: boolean;
  /** Null for whoever may not invite guests to calls. */
  guestApi: GuestLinkApi | null;
  /** Null where there are no calls, and so no guest links. */
  answersApi: GuestAnswersApi | null;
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
  const ref = useDismiss<HTMLDivElement>(onClose, !whole);
  // A press on the empty calendar only closes the card: it marks nothing yet.
  const closeOnly = useEffectEvent((press: PointerEvent) => {
    if (whole || !isOnEmptyGrid(press)) return;
    press.stopPropagation();
    takeClick();
    onClose();
  });
  useEffect(() => {
    const listener = (press: PointerEvent) => closeOnly(press);
    window.addEventListener("pointerdown", listener, true);
    return () => window.removeEventListener("pointerdown", listener, true);
  }, []);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(
    null,
  );
  const [confirming, setConfirming] = useState(false);
  const { event } = entry;
  const isPrivate = Boolean(event.isPrivate);
  const link = callLink(event, meetingLink);
  const outside = outsideGuests(event);
  // Without an event in the shared calendar, a guest link works for a day.
  const isTooSoon = isPrivate && !isWithinADay(entry);
  const guestRoom =
    guestApi && event.conference === "ROOM" && !isPast(event) && !isTooSoon
      ? event.roomId
      : null;
  const guestLink = useGuestLink(guestApi, guestRoom, notify);
  const { answers, remove } = useGuestAnswers(
    answersApi,
    event.conference === "ROOM" && !isPrivate ? event.roomId : null,
    notify,
  );
  const everybody = event.attendees.length + answers.length;

  /** The team's link opens nothing for somebody without an account. */
  async function linkForGuests(): Promise<string | null> {
    if (event.conference !== "ROOM") return link;
    if (!guestApi || !guestRoom) return null;
    try {
      return (await guestApi.makeGuestLink(guestRoom)).url;
    } catch (cause) {
      notify(
        `There is no link to the call in it. ${plainError(cause, "make the guest link")}`,
        "info",
      );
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
    // It still waits below the screen: without this the browser scrolls to it,
    // and the page jumps while it slides in.
    if (whole) return card.focus({ preventScroll: true });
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
    if (!card.contains(document.activeElement)) card.focus();
    // The answers come after the card has opened, and make it longer.
  }, [anchor, ref, whole, answers.length]);

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={spokenTitle(event)}
      tabIndex={-1}
      inert={whole === "leaving"}
      style={
        whole
          ? undefined
          : {
              width: WIDTH,
              visibility: place ? "visible" : "hidden",
              ...place,
            }
      }
      className={
        whole
          ? `cal-card absolute inset-0 z-40 flex flex-col bg-(--cal-surface) pb-[env(safe-area-inset-bottom)] focus:outline-none ${whole === "leaving" ? "cal-leaving" : ""}`
          : "cal-pop fixed z-50 flex max-h-[85dvh] max-w-[calc(100vw-1rem)] flex-col rounded-3xl bg-(--cal-raised) shadow-(--cal-shadow) focus:outline-none"
      }
    >
      <div
        className={`flex justify-end gap-0.5 ${whole ? "cal-head px-2 py-1 *:size-11!" : "px-3 pt-3"}`}
      >
        {whole && (
          <IconButton
            icon="close"
            label="Close"
            className="mr-auto"
            onClick={onClose}
          />
        )}
        {canEdit && (
          <IconButton icon="edit" label="Edit event" onClick={onEdit} />
        )}
        {!isPrivate && (
          <IconButton
            icon="link"
            label="Copy a link to this event"
            onClick={() => onCopy(eventLink(entry))}
          />
        )}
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
        {!isPrivate && (
          <IconButton
            icon="download"
            label="Download for another calendar"
            onClick={() => {
              // With people from outside, the file is for them.
              if (outside.length === 0) downloadIcs(event, link);
              else void linkForGuests().then((url) => downloadIcs(event, url));
            }}
          />
        )}
        {canEdit && (
          <IconButton
            icon="trash"
            label="Delete event"
            onClick={() => setConfirming(true)}
          />
        )}
        {!whole && <IconButton icon="close" label="Close" onClick={onClose} />}
      </div>
      <div
        className={`min-h-0 space-y-4 overflow-y-auto px-5 pt-1 pb-5 ${whole ? "flex-1 space-y-5! overscroll-contain" : ""}`}
      >
        <div className="flex gap-4" data-hue={eventHue(event)}>
          <span className="mt-2 ml-0.5 size-4 shrink-0 rounded-md bg-(--hue)" />
          <div className="min-w-0">
            <h2 className="text-[1.375rem] leading-7 [overflow-wrap:anywhere]">
              <EventTitle event={event} />
            </h2>
            <p className="mt-1 text-sm text-(--cal-dim)">
              {entryWhen({ ...entry, allDay: event.allDay })}
              {event.recurrence && (
                <span className="block">{REPEAT_LABELS[event.recurrence]}</span>
              )}
            </p>
            {isPrivate && (
              <p className="text-sm text-(--cal-dim)">
                Private. Only on this device
              </p>
            )}
          </div>
        </div>
        {confirming && (
          <div
            role="alert"
            className="rounded-2xl bg-(--cal-hover) p-4 text-sm"
          >
            <p>
              {event.recurrence
                ? "Delete this event and all its repeats"
                : "Delete this event"}
              {isPrivate ? "?" : " for everyone?"}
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
            <div
              className={`flex flex-wrap items-center ${isPrivate ? "gap-2" : "gap-1"}`}
            >
              <Button variant="primary" onClick={onJoin}>
                Join the call
              </Button>
              {link && isPrivate && event.conference === "ROOM" && (
                <Button icon="copy" onClick={() => onCopy(link)}>
                  Copy link
                </Button>
              )}
              {link && !isPrivate && (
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
            {guestApi && event.roomId && isTooSoon && !isPast(event) && (
              <p className="mt-2 text-xs text-(--cal-dim)">
                For somebody without an account, copy a guest link here on the
                day of the meeting.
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
        {!isPrivate && (
          <Line icon="people">
            <p>
              {everybody === 1 ? "1 guest" : everybody + " guests"}
              <span className="block text-xs text-(--cal-dim)">
                {countAnswers([
                  ...event.attendees.map(({ response }) => response),
                  ...answers.map(({ answer }) => answer),
                ])}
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
              {answers.map((answer) => (
                <GuestAnswerLine
                  key={answer.id}
                  answer={answer}
                  onRemove={canEdit ? remove : null}
                />
              ))}
            </ul>
          </Line>
        )}
        {creator && !isPrivate && (
          <Line icon="edit">
            Created by {creator.id === me ? "you" : creator.name}
          </Line>
        )}
      </div>
      {canAnswer && !isPrivate && (
        <footer className="flex items-center gap-2 border-t border-(--cal-line) px-5 py-3 text-sm">
          <span className="mr-auto font-medium">Are you coming?</span>
          {ANSWERS.map((answer) => (
            <Button
              key={answer}
              variant={mine?.response === answer ? "soft" : "outline"}
              className="h-9 px-4"
              aria-pressed={mine?.response === answer}
              onClick={() => onAnswer(answer)}
            >
              {ANSWER_LABELS[answer]}
            </Button>
          ))}
        </footer>
      )}
    </div>
  );
}
