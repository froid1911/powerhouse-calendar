import { useState } from "react";
import type { CalendarMember, CalendarRole, Weekday } from "../lib/api.js";
import { rememberProfile } from "../lib/identity.js";
import { WEEK_START, WEEKDAY_NAMES } from "../lib/schedule.js";
import type { Calendar } from "../lib/use-calendar.js";
import {
  Avatar,
  Button,
  Dialog,
  Field,
  IconButton,
  Input,
  Select,
} from "./ui.js";

const ROLES: Record<CalendarRole, string> = {
  OWNER: "Owner",
  ADMIN: "Admin",
  MEMBER: "Member",
  GUEST: "Guest",
};

const DURATIONS = [15, 25, 30, 45, 50, 60, 90, 120];
const TIMEZONES = Intl.supportedValuesOf("timeZone");
const WEEK = Array.from(
  { length: 7 },
  (_, index) => WEEKDAY_NAMES[(index + WEEK_START) % 7],
);

const toTime = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const toMinutes = (time: string) => {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
};
const shortDay = (day: Weekday) => day[0] + day.slice(1, 3).toLowerCase();

export function SettingsDialog({
  calendar,
  onClose,
}: {
  calendar: Calendar;
  onClose: () => void;
}) {
  const { snapshot, me, run, notify, identity } = calendar;
  const manages = me?.role === "OWNER" || me?.role === "ADMIN";
  const work =
    snapshot?.availability.filter((rule) => rule.kind === "WORK") ?? [];
  const [name, setName] = useState(snapshot?.name ?? "");
  const [timezone, setTimezone] = useState(snapshot?.timezone ?? "UTC");
  const [duration, setDuration] = useState(
    snapshot?.defaultDurationMinutes ?? 30,
  );
  const [days, setDays] = useState<Weekday[]>(work.map((rule) => rule.weekday));
  const [from, setFrom] = useState(toTime(work[0]?.startMinutes ?? 9 * 60));
  const [to, setTo] = useState(toTime(work[0]?.endMinutes ?? 17 * 60));
  const [myName, setMyName] = useState(me?.name ?? identity.name);
  const [email, setEmail] = useState(me?.email ?? "");
  const [removing, setRemoving] = useState<CalendarMember | null>(null);
  const [saving, setSaving] = useState(false);
  if (!snapshot) return null;
  const zones = TIMEZONES.includes(timezone)
    ? TIMEZONES
    : [timezone, ...TIMEZONES];

  async function save() {
    if (!snapshot) return;
    setSaving(true);
    let saved = true;
    if (
      me &&
      (myName.trim() !== me.name || email.trim() !== (me.email ?? ""))
    ) {
      saved = await run((api) =>
        api.updateProfile({ name: myName.trim(), email: email.trim() || null }),
      );
      if (saved) rememberProfile(myName.trim(), email.trim());
    }
    const changed =
      name.trim() !== snapshot.name ||
      timezone !== snapshot.timezone ||
      duration !== snapshot.defaultDurationMinutes;
    if (saved && manages && changed) {
      saved = await run((api) =>
        api.setSettings({
          name: name.trim(),
          description: snapshot.description,
          timezone,
          defaultDurationMinutes: duration,
        }),
      );
    }
    const before = work
      .map((rule) => `${rule.weekday}${rule.startMinutes}-${rule.endMinutes}`)
      .sort()
      .join();
    const after = days
      .map((day) => `${day}${toMinutes(from)}-${toMinutes(to)}`)
      .sort()
      .join();
    if (saved && manages && before !== after) {
      saved = await run((api) =>
        api.setWorkingHours({
          weekdays: days,
          startMinutes: toMinutes(from),
          // Midnight at the end of the day reads 00:00.
          endMinutes: toMinutes(to) || 1440,
        }),
      );
    }
    setSaving(false);
    if (saved) {
      notify("Settings saved");
      onClose();
    }
  }

  return (
    <Dialog
      title="Settings"
      onClose={onClose}
      className="max-w-2xl"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={saving}
            onClick={() => void save()}
          >
            {saving ? "Saving…" : "Save settings"}
          </Button>
        </>
      }
    >
      <div className="space-y-8">
        {me && (
          <section>
            <h3 className="mb-3 font-medium">You</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name">
                <Input
                  value={myName}
                  maxLength={80}
                  onChange={(change) => setMyName(change.target.value)}
                />
              </Field>
              <Field
                label="Email"
                hint="Invitations to this address show up as yours."
              >
                <Input
                  type="email"
                  value={email}
                  onChange={(change) => setEmail(change.target.value)}
                />
              </Field>
            </div>
          </section>
        )}
        <fieldset disabled={!manages} className="disabled:opacity-60">
          <h3 className="mb-3 font-medium">Calendar</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Calendar name">
              <Input
                value={name}
                maxLength={120}
                onChange={(change) => setName(change.target.value)}
              />
            </Field>
            <Field label="Length of a new event">
              <Select
                value={duration}
                onChange={(change) => setDuration(Number(change.target.value))}
              >
                {[...new Set([...DURATIONS, duration])]
                  .sort((a, b) => a - b)
                  .map((minutes) => (
                    <option key={minutes} value={minutes}>
                      {minutes} minutes
                    </option>
                  ))}
              </Select>
            </Field>
            <Field
              label="Timezone"
              hint="Working hours use it. Events show in your own time."
            >
              <Select
                value={timezone}
                onChange={(change) => setTimezone(change.target.value)}
              >
                {zones.map((zone) => (
                  <option key={zone} value={zone}>
                    {zone.replaceAll("_", " ")}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="mt-5 text-sm">
            <span className="mb-1.5 block font-medium">Working hours</span>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
              <div className="flex gap-1">
                {WEEK.map((day) => (
                  <button
                    key={day}
                    type="button"
                    aria-pressed={days.includes(day)}
                    onClick={() =>
                      setDays(
                        days.includes(day)
                          ? days.filter((item) => item !== day)
                          : [...days, day],
                      )
                    }
                    className="size-10 rounded-full border border-(--cal-line) text-xs font-medium aria-pressed:border-transparent aria-pressed:bg-(--cal-accent) aria-pressed:text-(--cal-on-accent)"
                  >
                    {shortDay(day)}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <Input
                  type="time"
                  aria-label="Working hours start"
                  className="!w-28"
                  value={from}
                  onChange={(change) => setFrom(change.target.value)}
                />
                to
                <Input
                  type="time"
                  aria-label="Working hours end"
                  className="!w-28"
                  value={to}
                  onChange={(change) => setTo(change.target.value)}
                />
              </div>
            </div>
          </div>
        </fieldset>
        <section>
          <h3 className="mb-2 font-medium">Members</h3>
          <ul className="space-y-1">
            {snapshot.members.map((member) => {
              const editable =
                manages &&
                member.id !== me?.id &&
                (member.role !== "OWNER" || me?.role === "OWNER");
              return (
                <li
                  key={member.id}
                  className="flex items-center gap-3 py-1 text-sm"
                >
                  <Avatar id={member.id} name={member.name} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">
                      {member.name}
                      {member.id === me?.id && " (you)"}
                    </span>
                    {member.email && (
                      <span className="block truncate text-xs text-(--cal-dim)">
                        {member.email}
                      </span>
                    )}
                  </span>
                  {removing?.id === member.id ? (
                    <>
                      <Button
                        variant="danger"
                        className="h-9 border border-(--cal-line)"
                        onClick={() => {
                          setRemoving(null);
                          void run((api) => api.removeMember(member.id));
                        }}
                      >
                        Remove
                      </Button>
                      <Button className="h-9" onClick={() => setRemoving(null)}>
                        Keep
                      </Button>
                    </>
                  ) : editable ? (
                    <>
                      <Select
                        aria-label={`Role of ${member.name}`}
                        className="!w-32"
                        value={member.role}
                        onChange={(change) =>
                          void run((api) =>
                            api.setMemberRole(
                              member.id,
                              change.target.value as CalendarRole,
                            ),
                          )
                        }
                      >
                        {Object.entries(ROLES)
                          .filter(
                            ([role]) =>
                              role !== "OWNER" || me?.role === "OWNER",
                          )
                          .map(([role, label]) => (
                            <option key={role} value={role}>
                              {label}
                            </option>
                          ))}
                      </Select>
                      <IconButton
                        icon="trash"
                        label={`Remove ${member.name}`}
                        onClick={() => setRemoving(member)}
                      />
                    </>
                  ) : (
                    <span className="text-(--cal-dim)">
                      {ROLES[member.role]}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </Dialog>
  );
}
