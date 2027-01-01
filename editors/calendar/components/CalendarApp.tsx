import { usePHNavigation } from "@powerhousedao/reactor-browser";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
} from "react";
import type { CalendarEvent, EventInput } from "../lib/api.js";
import {
  downloadIcs,
  isPast,
  mailtoLink,
  outsideGuests,
} from "../lib/invite.js";
import {
  addMinutes,
  atMinute,
  dateKey,
  entryAt,
  shiftDate,
  startOfDay,
  viewTitle,
  isSameDay,
  weekDays,
  type Entry,
  type ScheduleView,
} from "../lib/schedule.js";
import { plainError } from "../lib/plain-error.js";
import {
  kindOf,
  showCalendar,
  type CalendarKind,
} from "../lib/private/calendars.js";
import { saveEvent } from "../lib/private/save-event.js";
import { useCalendars } from "../lib/private/use-calendars.js";
import { useBack } from "../lib/phone/back.js";
import { useLast, useLeaving } from "../lib/phone/leaving.js";
import { useBehindBody } from "../lib/phone/page-mark.js";
import { usePhone } from "../lib/phone/screen.js";
import { useCalendar } from "../lib/use-calendar.js";
import { knockText } from "../lib/guests.js";
import { useDriveIcon } from "../lib/use-drive-icon.js";
import { usePlan } from "../lib/use-plan.js";
import { useReminders } from "../lib/use-reminders.js";
import { useWaiting } from "../lib/use-waiting.js";
import { useWeekStart } from "../lib/week-start.js";
import type { GuestLinkApi } from "../lib/use-guest-link.js";
import { sameId } from "../../../lib/address.js";
import { can } from "../../../lib/schedule.js";
import { Agenda } from "./Agenda.js";
import { EventCard } from "./EventCard.js";
import type { OpenEntry } from "./EventChip.js";
import { EventDialog } from "./EventDialog.js";
import { JoinPanel } from "./JoinPanel.js";
import { Meeting, useCall } from "./meeting/Meeting.js";
import { MonthGrid } from "./MonthGrid.js";
import { PhoneCalendar } from "./phone/PhoneCalendar.js";
import { PlanCard } from "./PlanCard.js";
import { Calendars } from "./private/Calendars.js";
import { PrivateNotice } from "./private/PrivateNotice.js";
import { SettingsDialog } from "./SettingsDialog.js";
import { CallPill, Sidebar } from "./Sidebar.js";
import { TimeGrid } from "./TimeGrid.js";
import { Button, Dialog, IconButton, Notice, Select, Spinner } from "./ui.js";
import { VIEWS } from "./views.js";

const VIEW_KEY = "calendar:view";

function initialView(): ScheduleView {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(VIEW_KEY);
  } catch {
    // Storage is blocked; the default view is fine.
  }
  return VIEWS.find((view) => view.value === stored)?.value ?? "week";
}

const inUrl = (name: string) => new URLSearchParams(location.search).get(name);
const meetingInUrl = () => inUrl("meet");
/** A link to an event asks for it once, when the calendar is there. */
const eventInUrl = () => {
  const id = inUrl("event");
  return id ? { id, on: inUrl("on") } : null;
};

/** Whole days are kept as plain dates, without a clock. */
const plainDay = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00`);
const startOf = ({ allDay, startAt }: CalendarEvent) =>
  allDay ? plainDay(startAt) : new Date(startAt);

export function CalendarApp() {
  useDriveIcon();
  useBehindBody();
  const calendar = useCalendar();
  const {
    snapshot,
    status,
    me,
    identity,
    features,
    run,
    notify,
    meetingLink,
    eventLink,
    api,
  } = calendar;
  const { mine, shown, all, inView, mayShare, options, usual, write } =
    useCalendars(calendar);
  const navigation = usePHNavigation();
  const call = useCall();
  const [view, setView] = useState(initialView);
  const [date, setDate] = useState(() => startOfDay(new Date()));
  const [open, setOpen] = useState<{ entry: Entry; anchor: DOMRect } | null>(
    null,
  );
  const [invited, setInvited] = useState<CalendarEvent | null>(null);
  const [settings, setSettings] = useState(false);
  const [sidebar, setSidebar] = useState(() => window.innerWidth >= 1024);
  const [looking, setLooking] = useState(() =>
    Boolean(meetingInUrl() ?? eventInUrl()),
  );
  const [asked, setAsked] = useState<ReturnType<typeof eventInUrl> | "gone">(
    eventInUrl,
  );
  const [startingCall, setStartingCall] = useState(false);
  const [meeting, setMeeting] = useState<string | null>(meetingInUrl);
  const phone = usePhone();
  const firstDay = useWeekStart();
  const days = useMemo(
    () => (view === "day" ? [date] : weekDays(date)),
    [view, date, firstDay],
  );
  const live = features?.live ?? false;
  const planning = usePlan(live, options, save, {
    mayMake: mayShare && live,
    make: makeRoom,
    linkOf: meetingLink,
  });
  const { plan } = planning;
  /** The view that a press on a date led away from, for "back" on a phone. */
  const [cameFrom, setCameFrom] = useState<ScheduleView | null>(null);
  const canCreate = options.length > 0;
  const guestApi = mayShare && features?.live ? api : null;
  const knocks = knockText(
    useWaiting(
      api,
      !meeting && call.status !== "idle" && call.roomId ? call.roomId : null,
    ),
  );
  useReminders(all, identity.id, (text) => notify(text, "info"));
  useBack(phone && cameFrom !== null, () => {
    if (cameFrom) chooseView(cameFrom);
  });
  useBack(phone && open !== null, () => setOpen(null));
  useBack(phone && settings, () => setSettings(false));
  useBack(phone && invited !== null, () => setInvited(null));
  const openPhase = useLeaving(open !== null);
  const lastOpen = useLast(open);

  // Another date in the form shows that date behind it. Not the first one: the
  // form of a repeating event has the date it began on.
  const planned = plan?.isFull ? dateKey(plan.range.start) : null;
  const [followed, setFollowed] = useState(planned);
  if (planned !== followed) {
    setFollowed(planned);
    if (
      planned &&
      plan &&
      followed &&
      (view === "day" || view === "week") &&
      !days.some((day) => dateKey(day) === planned)
    )
      setDate(startOfDay(plan.range.start));
  }

  // What somebody plans for themselves goes as they sign out.
  const [reader, setReader] = useState(identity.id);
  if (!sameId(reader, identity.id)) {
    setReader(identity.id);
    if (plan?.form.calendar === "private" || plan?.event?.isPrivate)
      planning.discard();
  }

  // The address names the open meeting, so a reload or a copied address leads back to it.
  useEffect(() => {
    if (meetingInUrl() === meeting) return;
    navigation.setSearch(
      (before) => ({ ...before, meet: meeting ?? undefined }),
      { replace: true },
    );
  }, [meeting, navigation]);

  // What a link asks for is shown on its day, in the middle of the window.
  if (asked && asked !== "gone" && snapshot && status === "ready") {
    const event = snapshot.events.find(({ id }) => id === asked.id);
    const entry = event && entryAt(event, asked.on);
    setAsked(entry ? null : "gone");
    if (entry) {
      const [x, y] = [window.innerWidth / 2 - 216, window.innerHeight / 5];
      setDate(startOfDay(entry.start));
      setOpen({ entry, anchor: new DOMRect(x, y, 0, 0) });
    }
  }
  // It was followed, so a reload doesn't do that again.
  useEffect(() => {
    if ((asked && asked !== "gone") || !eventInUrl()) return;
    if (asked) notify("This event isn't in the calendar any more.", "info");
    else showCalendar("shared", true);
    navigation.setSearch(
      (before) => ({ ...before, event: undefined, on: undefined }),
      { replace: true },
    );
  }, [asked, notify, navigation]);

  // Somebody deleted the event that is open.
  if (open && all && !all.events.some(({ id }) => id === open.entry.event.id))
    setOpen(null);

  const canEdit = useCallback(
    ({ event }: Entry) =>
      event.isPrivate ||
      (me
        ? can(me.role, "editAnyEvent", false) ||
          can(me.role, "editOwnEvent", sameId(event.createdBy, me.id))
        : false),
    [me],
  );

  function chooseView(next: ScheduleView) {
    setView(next);
    setCameFrom(null);
    try {
      localStorage.setItem(VIEW_KEY, next);
    } catch {
      // Storage is blocked; the view lasts until the page closes.
    }
  }

  function showDay(day: Date) {
    setDate(startOfDay(day));
    chooseView("day");
    if (view !== "day") setCameFrom(view);
  }

  /** Goes to where an event is, unless that is in sight. */
  function showEntry(event: CalendarEvent) {
    const day = startOfDay(startOf(event));
    const isInSight =
      view === "month"
        ? day.getMonth() === date.getMonth() &&
          day.getFullYear() === date.getFullYear()
        : days.some((shown) => isSameDay(shown, day));
    if (!isInSight) setDate(day);
  }

  /** With something planned, a press on the calendar only clears it. */
  const press = useRef<{ x: number; y: number; clears: boolean } | null>(null);
  const guard = {
    onPointerDownCapture: ({ clientX, clientY }: PointerEvent) => {
      press.current = { x: clientX, y: clientY, clears: plan !== null };
    },
    onClickCapture: (event: MouseEvent) => {
      const { x, y, clears } = press.current ?? {
        ...{ x: event.clientX, y: event.clientY, clears: plan !== null },
      };
      press.current = null;
      const wasDragged = Math.hypot(event.clientX - x, event.clientY - y) > 5;
      if (!clears || wasDragged) return;
      if ((event.target as Element).closest("[data-mark]")) return;
      event.preventDefault();
      event.stopPropagation();
      planning.close();
    },
  };

  /** Marks a time for a new event; its card comes from below. */
  function create(
    start: Date,
    end: Date,
    allDay: boolean,
    { guestId, isFull = false }: { guestId?: string; isFull?: boolean } = {},
  ) {
    if (!snapshot || !canCreate || open) return;
    const guests = snapshot.members.filter(
      (member) => member.id === me?.id || member.id === guestId,
    );
    planning.start(
      {
        start,
        end,
        allDay,
        guests: guests.sort((a) => (a.id === me?.id ? -1 : 1)),
        calendar: guestId ? "shared" : usual,
      },
      isFull,
    );
  }

  /** A new event at the next half hour, or in the morning of another day. */
  function createSoon(guestId?: string) {
    // What is planned already goes on, with that person.
    if (plan) {
      const guest = snapshot?.members.find((member) => member.id === guestId);
      const { guests } = plan.form;
      // Nobody else can be in a private event, so it becomes a shared one. An
      // event that is private already only does so in its form.
      if (guest && !plan.event?.isPrivate) {
        const isThere = guests.some(({ id }) => id === guest.id);
        planning.change({
          ...plan.form,
          calendar: "shared",
          guests: isThere ? guests : [...guests, guest],
        });
      }
      planning.open();
      return;
    }
    const now = new Date();
    const start =
      dateKey(date) === dateKey(now)
        ? new Date(Math.ceil(now.getTime() / 1_800_000) * 1_800_000)
        : atMinute(date, 9 * 60);
    create(
      start,
      addMinutes(start, snapshot?.defaultDurationMinutes ?? 30),
      false,
      { guestId, isFull: true },
    );
  }

  function edit(entry: Entry) {
    const { event } = entry;
    // Repeats share one event, so the form shows its first date.
    setOpen(null);
    planning.start(
      {
        event,
        start: startOf(event),
        end: event.allDay ? plainDay(event.endAt) : new Date(event.endAt),
        allDay: event.allDay,
        guests: event.attendees,
      },
      true,
    );
  }

  async function save(
    input: EventInput,
    to: CalendarKind,
    existing?: CalendarEvent,
  ): Promise<boolean> {
    const result = await saveEvent(write, to, input, existing);
    if (!result) return false;
    const { event: saved, isLeft } = result;
    // It is never saved out of sight.
    showCalendar(to, true);
    const before = new Set(existing?.attendees.map((attendee) => attendee.id));
    if (isLeft) notify(isLeft, "error");
    else if (
      saved &&
      outsideGuests(saved).some((guest) => !before.has(guest.id))
    )
      setInvited(saved);
    else if (!phone) notify(existing ? "Changes saved" : "Event created");
    // On a phone a message would cover the calendar: it shows the event itself.
    else if (saved && !saved.recurrence) showEntry(saved);
    return true;
  }

  function move(entry: Entry, start: Date, end: Date) {
    const { event } = entry;
    // Moving one repeat moves them all by the same amount.
    const shift = start.getTime() - entry.start.getTime();
    const startAt = new Date(Date.parse(event.startAt) + shift);
    const endAt = new Date(startAt.getTime() + end.getTime() - start.getTime());
    void write(kindOf(event), "move the event", (from) =>
      from.updateEvent(event.id, {
        startAt: startAt.toISOString(),
        endAt: endAt.toISOString(),
      }),
    ).then(
      (ok) =>
        ok && notify(event.recurrence ? "All repeats moved" : "Event moved"),
    );
  }

  function join(event: CalendarEvent) {
    setOpen(null);
    if (event.conference === "LINK" && event.conferenceUrl) {
      window.open(event.conferenceUrl, "_blank", "noopener,noreferrer");
    } else if (event.roomId) setMeeting(event.roomId);
    else
      notify(
        "This event's room isn't ready yet. Try again in a moment.",
        "error",
      );
  }

  /** A room that no event of the shared calendar names. */
  async function makeRoom(): Promise<string> {
    if (!api) throw new Error("The calendar isn't open yet. Try again.");
    return (await api.startInstantRoom()).id;
  }

  async function meetNow() {
    setStartingCall(true);
    try {
      setMeeting(await makeRoom());
    } catch (cause) {
      notify(plainError(cause, "start the call"), "error");
    }
    setStartingCall(false);
  }

  const copy = (text: string) =>
    navigator.clipboard.writeText(text).then(
      () => notify("Link copied"),
      () => notify("The link couldn't be copied", "error"),
    );

  if (meeting) {
    return (
      <div className="cal-app cal-stage fixed inset-0 z-100">
        <Meeting
          key={meeting}
          calendar={calendar}
          roomId={meeting}
          onClose={() => setMeeting(null)}
          onMinimize={() => setMeeting(null)}
        />
      </div>
    );
  }

  if (status === "error" || !snapshot || !all || !inView) {
    return (
      <div className="cal-app grid h-full min-h-96 place-items-center bg-(--cal-canvas) p-6">
        {status === "loading" && (
          <Spinner label={`Opening ${calendar.driveName}…`} />
        )}
        {status === "empty" && (
          <div className="w-full max-w-md rounded-3xl bg-(--cal-surface) p-8">
            <h1 className="mb-2 text-2xl font-medium">Set up your calendar</h1>
            <JoinPanel calendar={calendar} />
          </div>
        )}
        {status === "error" && (
          <div className="max-w-md text-center">
            <h1 className="text-xl font-medium">{calendar.driveName}</h1>
            <p role="alert" className="mt-2 text-(--cal-dim)">
              {calendar.error}
            </p>
            <Button
              variant="primary"
              className="mt-6"
              onClick={calendar.reload}
            >
              Try again
            </Button>
          </div>
        )}
      </div>
    );
  }

  const liveCall = call.roomId && call.status !== "idle" ? call : null;
  const callPill = liveCall && (
    <CallPill
      title={liveCall.title}
      knocks={knocks}
      onReturn={() => setMeeting(liveCall.roomId)}
    />
  );
  const shownEntry = phone && openPhase === "leaving" ? lastOpen : open;
  const openEvent =
    shownEntry &&
    all.events.find((event) => event.id === shownEntry.entry.event.id);
  const openEntry: OpenEntry = (entry, anchor) => setOpen({ entry, anchor });
  const lookingNotice = !me && looking && (
    <div className="mx-4 mb-3 flex shrink-0 flex-wrap items-center gap-3 rounded-2xl bg-(--cal-soft) px-5 py-3 text-sm text-(--cal-on-soft)">
      <span className="mr-auto">
        You're looking at this calendar. Join it to plan events and answer
        invitations.
      </span>
      <Button
        variant="primary"
        className="h-9"
        onClick={() => setLooking(false)}
      >
        Join calendar
      </Button>
    </div>
  );

  const notices = (
    <>
      {lookingNotice}
      <PrivateNotice mine={mine} notify={notify} />
    </>
  );
  const calendars = (
    <Calendars name={snapshot.name} shown={shown} mine={mine} />
  );

  return (
    <div
      className={`cal-app relative flex h-full flex-col overflow-hidden bg-(--cal-canvas) ${phone ? "" : "min-h-[36rem]"}`}
    >
      {phone ? (
        <PhoneCalendar
          snapshot={inView}
          everything={all}
          view={view}
          date={date}
          me={identity.id}
          live={live}
          planning={planning}
          canCreate={canCreate}
          mayShare={mayShare}
          calendars={calendars}
          startingCall={startingCall}
          call={callPill}
          notice={notices}
          guard={guard}
          onView={chooseView}
          onDate={setDate}
          onSelectDay={showDay}
          onOpen={openEntry}
          onPick={create}
          onCreate={() => createSoon()}
          onInvite={createSoon}
          onMeetNow={() => void meetNow()}
          onJoin={(entry) => join(entry.event)}
          onSettings={() => setSettings(true)}
        />
      ) : (
        <>
          <header className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-2 px-4 py-3">
            <IconButton
              icon="menu"
              label={sidebar ? "Hide the sidebar" : "Show the sidebar"}
              aria-expanded={sidebar}
              onClick={() => setSidebar(!sidebar)}
            />
            <h1 className="mr-4 max-w-64 truncate text-xl font-medium">
              {snapshot.name}
            </h1>
            <Button onClick={() => setDate(startOfDay(new Date()))}>
              Today
            </Button>
            <div className="flex">
              <IconButton
                icon="left"
                label="Earlier"
                onClick={() => setDate(shiftDate(date, view, -1))}
              />
              <IconButton
                icon="right"
                label="Later"
                onClick={() => setDate(shiftDate(date, view, 1))}
              />
            </div>
            <h2 aria-live="polite" className="text-xl">
              {viewTitle(date, view)}
            </h2>
            <div className="ml-auto flex min-w-0 items-center gap-2">
              {callPill}
              <Select
                aria-label="View"
                className="!w-32 !rounded-full"
                value={view}
                onChange={(change) =>
                  chooseView(change.target.value as ScheduleView)
                }
              >
                {VIEWS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
              <IconButton
                icon="settings"
                label="Settings"
                onClick={() => setSettings(true)}
              />
            </div>
          </header>

          {notices}

          <div className="flex min-h-0 flex-1">
            {sidebar && (
              <aside className="w-68 shrink-0 max-lg:absolute max-lg:inset-y-0 max-lg:top-16 max-lg:left-0 max-lg:z-30 max-lg:rounded-r-3xl max-lg:bg-(--cal-canvas) max-lg:shadow-(--cal-shadow)">
                <Sidebar
                  snapshot={inView}
                  date={date}
                  me={identity.id}
                  canCreate={canCreate}
                  mayShare={mayShare}
                  calendars={calendars}
                  live={live}
                  startingCall={startingCall}
                  onDate={(day) => setDate(startOfDay(day))}
                  onCreate={() => createSoon()}
                  onMeetNow={() => void meetNow()}
                  onJoin={(entry) => join(entry.event)}
                  onInvite={createSoon}
                />
              </aside>
            )}
            {/* The card comes up in the middle of the calendar, not of the app. */}
            <div className="relative flex min-w-0 flex-1">
              <main
                {...guard}
                className="relative mr-4 mb-4 min-w-0 flex-1 overflow-hidden rounded-3xl bg-(--cal-surface) max-lg:ml-4"
              >
                {(view === "day" || view === "week") && (
                  <TimeGrid
                    snapshot={inView}
                    days={days}
                    me={identity.id}
                    plan={plan}
                    canCreate={canCreate && !open}
                    canEdit={canEdit}
                    onOpen={openEntry}
                    onCreate={create}
                    onMark={planning.mark}
                    onOpenPlan={planning.open}
                    onMove={move}
                    onSelectDay={showDay}
                  />
                )}
                {view === "month" && (
                  <MonthGrid
                    snapshot={inView}
                    date={date}
                    me={identity.id}
                    plan={plan}
                    onOpen={openEntry}
                    onPick={(day) => {
                      const start = atMinute(day, 9 * 60);
                      const length = snapshot.defaultDurationMinutes;
                      create(start, addMinutes(start, length), false);
                    }}
                    onOpenPlan={planning.open}
                    onSelectDay={showDay}
                  />
                )}
                {view === "agenda" && (
                  <Agenda
                    snapshot={inView}
                    date={date}
                    onOpen={openEntry}
                    onJoin={(entry) => join(entry.event)}
                    onCreate={canCreate ? () => createSoon() : undefined}
                  />
                )}
              </main>
              <PlanCard
                // Whoever signs in next sees nothing of it.
                key={identity.id}
                planning={planning}
                me={identity.id}
              />
            </div>
          </div>
        </>
      )}

      {shownEntry && openEvent && (
        <EventCard
          key={shownEntry.entry.key}
          entry={{ ...shownEntry.entry, event: openEvent }}
          anchor={shownEntry.anchor}
          whole={phone ? openPhase : null}
          snapshot={snapshot}
          me={identity.id}
          canEdit={canEdit({ ...shownEntry.entry, event: openEvent })}
          canAnswer={Boolean(me)}
          guestApi={guestApi}
          answersApi={live ? api : null}
          meetingLink={meetingLink}
          eventLink={eventLink}
          onJoin={() => join(openEvent)}
          onEdit={() => edit({ ...shownEntry.entry, event: openEvent })}
          onRemove={async () => {
            const removed = await write(
              kindOf(openEvent),
              "delete the event",
              (from) => from.removeEvent(openEvent.id),
            );
            if (removed) {
              setOpen(null);
              notify("Event deleted");
            }
            return removed;
          }}
          onAnswer={(response) =>
            void run("save your answer", (from) =>
              from.rsvp(openEvent.id, response),
            )
          }
          onCopy={(text) => void copy(text)}
          notify={notify}
          onClose={() => setOpen(null)}
        />
      )}
      {!phone && plan?.isFull && (
        <EventDialog
          key={plan.id}
          planning={planning}
          snapshot={all}
          me={identity.id}
          live={live}
        />
      )}
      {settings && (
        <SettingsDialog
          calendar={calendar}
          mine={mine}
          onClose={() => setSettings(false)}
        />
      )}
      {!me && !looking && (
        <Dialog
          title={`Join ${snapshot.name}`}
          onClose={() => setLooking(true)}
          className="max-w-md"
        >
          <JoinPanel calendar={calendar} />
        </Dialog>
      )}
      {invited && (
        <InviteDialog
          event={invited}
          guestApi={guestApi}
          onCopy={(text) => void copy(text)}
          onClose={() => setInvited(null)}
        />
      )}
    </div>
  );
}

/** The calendar sends no email, so the reader passes the invitation on. */
function InviteDialog({
  event,
  guestApi,
  onCopy,
  onClose,
}: {
  event: CalendarEvent;
  guestApi: GuestLinkApi | null;
  onCopy: (text: string) => void;
  onClose: () => void;
}) {
  const guests = outsideGuests(event).map((guest) => guest.name);
  // Not the team's link: that one opens nothing without an account.
  const guestRoom =
    guestApi && event.conference === "ROOM" && !isPast(event)
      ? event.roomId
      : null;
  const [made, setMade] = useState<{
    link: string | null;
    problem?: string;
  } | null>(
    guestRoom
      ? null
      : { link: event.conference === "LINK" ? event.conferenceUrl : null },
  );
  useEffect(() => {
    if (!guestApi || !guestRoom) return;
    let isCurrent = true;
    guestApi.makeGuestLink(guestRoom).then(
      ({ url }) => isCurrent && setMade({ link: url }),
      (cause: unknown) =>
        isCurrent &&
        setMade({
          link: null,
          problem: plainError(cause, "make the guest link"),
        }),
    );
    return () => {
      isCurrent = false;
    };
  }, [guestApi, guestRoom]);
  const link = made?.link ?? null;
  return (
    <Dialog
      title="Send the invitation"
      onClose={onClose}
      footer={
        <Button variant="primary" onClick={onClose}>
          Done
        </Button>
      }
    >
      <p className="text-sm">
        {event.title} is saved. {guests.join(", ")}{" "}
        {guests.length === 1 ? "isn't a member" : "aren't members"} of this
        calendar yet, so let them know yourself.
        {guestRoom &&
          !made?.problem &&
          " The invitation has a guest link: they need no account, and somebody in the call lets them in."}
      </p>
      {made?.problem && (
        <div className="mt-4">
          <Notice>
            There is no link to the call in the invitation. {made.problem}
          </Notice>
        </div>
      )}
      <div className="mt-5 flex flex-wrap gap-2">
        <Button
          variant="soft"
          icon="mail"
          disabled={!made}
          onClick={() => window.open(mailtoLink(event, link), "_self")}
        >
          Write an email
        </Button>
        <Button
          icon="download"
          disabled={!made}
          onClick={() => downloadIcs(event, link)}
        >
          Download calendar file
        </Button>
        {(guestRoom ? !made?.problem : link) && (
          <Button
            icon="copy"
            disabled={!link}
            onClick={() => link && onCopy(link)}
          >
            {guestRoom ? "Copy guest link" : "Copy call link"}
          </Button>
        )}
      </div>
    </Dialog>
  );
}
