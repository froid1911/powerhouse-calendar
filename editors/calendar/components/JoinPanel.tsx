import { openRenown } from "@powerhousedao/reactor-browser";
import { useState, type FormEvent } from "react";
import { rememberProfile } from "../lib/identity.js";
import { LOCAL_TIMEZONE } from "../lib/schedule.js";
import type { Calendar } from "../lib/use-calendar.js";
import { Button, Field, Input } from "./ui.js";

/** Sets up a drive's first calendar, or lets the reader join the one it has. */
export function JoinPanel({ calendar }: { calendar: Calendar }) {
  const { snapshot, identity, features, run, driveName } = calendar;
  const [name, setName] = useState(identity.name);
  const [email, setEmail] = useState(identity.email);
  const [calendarName, setCalendarName] = useState(driveName);
  const [saving, setSaving] = useState(false);

  if (features?.checksIdentity && !identity.signedIn) {
    return (
      <div>
        <p className="text-sm text-(--cal-dim)">
          Sign in first. This workspace only works with people it knows.
        </p>
        <Button variant="primary" className="mt-6" onClick={() => openRenown()}>
          Sign in with Renown
        </Button>
      </div>
    );
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    const yourName = name.trim();
    rememberProfile(yourName, email.trim());
    const contact = email.trim() ? { email: email.trim() } : {};
    await run(
      snapshot ? "add you to the calendar" : "create the calendar",
      (api) =>
        snapshot
          ? api.join({ yourName, ...contact })
          : api.setUp({
              name: calendarName.trim(),
              timezone: LOCAL_TIMEZONE,
              yourName,
              ...contact,
            }),
    );
    setSaving(false);
  }

  return (
    <form onSubmit={(event) => void submit(event)}>
      <p className="text-sm text-(--cal-dim)">
        {snapshot
          ? "Then others can invite you, and you can plan events yourself."
          : "People who may edit this drive can join by themselves. You can add everybody else in Settings."}
      </p>
      <div className="mt-6 space-y-4">
        {!snapshot && (
          <Field label="Calendar name">
            <Input
              required
              maxLength={120}
              value={calendarName}
              onChange={(change) => setCalendarName(change.target.value)}
            />
          </Field>
        )}
        <Field label="Your name">
          <Input
            data-autofocus
            required
            maxLength={80}
            autoComplete="name"
            value={name}
            onChange={(change) => setName(change.target.value)}
          />
        </Field>
        <Field
          label="Your email (optional)"
          hint="Invitations to this address show up as yours."
        >
          <Input
            type="email"
            autoComplete="email"
            value={email}
            onChange={(change) => setEmail(change.target.value)}
          />
        </Field>
      </div>
      <Button
        type="submit"
        variant="primary"
        className="mt-6 w-full"
        disabled={saving}
      >
        {snapshot ? "Join calendar" : "Create calendar"}
      </Button>
    </form>
  );
}
