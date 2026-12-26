import { useEffect, useEffectEvent } from "react";
import type { CalendarSnapshot } from "./api.js";
import { addDays, entriesBetween, formatDuration } from "./schedule.js";

const CHECK_MS = 15_000;
/** A reminder missed for longer than this, such as in a sleeping laptop, is dropped. */
const LATE_MS = 5 * 60_000;
const shown = new Set<string>();

/** Reminds the reader of their events while the calendar is open in a tab. */
export function useReminders(
  snapshot: CalendarSnapshot | null,
  me: string,
  notify: (message: string) => void,
): void {
  const check = useEffectEvent(() => {
    if (!snapshot) return;
    const now = Date.now();
    for (const entry of entriesBetween(
      snapshot.events,
      new Date(now),
      addDays(new Date(now), 8),
    )) {
      const mine = entry.event.attendees.find((attendee) => attendee.id === me);
      const minutes = entry.event.reminders[0]?.minutesBefore;
      if (!mine || mine.response === "NO" || minutes === undefined) continue;
      const due = entry.start.getTime() - minutes * 60_000;
      const key = `${entry.key}/${minutes}`;
      if (now < due || now - due > LATE_MS || shown.has(key)) continue;
      shown.add(key);
      const left = Math.round((entry.start.getTime() - now) / 60_000);
      const text = `${entry.event.title} ${left > 0 ? `starts in ${formatDuration(left)}` : "starts now"}`;
      notify(text);
      if (
        "Notification" in window &&
        Notification.permission === "granted" &&
        document.hidden
      ) {
        new Notification(text);
      }
    }
  });
  useEffect(() => {
    const timer = setInterval(check, CHECK_MS);
    return () => clearInterval(timer);
  }, []);
}
