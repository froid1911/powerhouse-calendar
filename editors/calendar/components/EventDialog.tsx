import type { CalendarSnapshot } from "../lib/api.js";
import type { Planning } from "../lib/use-plan.js";
import { EventFields } from "./EventFields.js";
import { Button, Dialog, Notice } from "./ui.js";

/** The whole form of an event, on a computer. A phone has it in its sheet. */
export function EventDialog({
  planning,
  snapshot,
  me,
  live,
}: {
  planning: Planning;
  snapshot: CalendarSnapshot;
  me: string;
  /** Whether this Switchboard can hold calls in meeting rooms. */
  live: boolean;
}) {
  const { plan, change, save, discard, isTyped } = planning;
  if (!plan) return null;
  const { event, form, isSaving, problem } = plan;
  return (
    <Dialog
      title={event ? "Edit event" : "New event"}
      onClose={discard}
      outside={isSaving ? "stay" : isTyped() ? "ask" : "close"}
      className="max-w-4xl"
      footer={
        <>
          <Button onClick={discard}>Cancel</Button>
          <Button
            type="submit"
            form="calendar-event"
            variant="primary"
            disabled={isSaving}
          >
            {isSaving ? "Saving…" : event ? "Save changes" : "Create event"}
          </Button>
        </>
      }
    >
      <form
        id="calendar-event"
        onSubmit={(submitted) => {
          submitted.preventDefault();
          void save();
        }}
        className="space-y-5"
      >
        <input
          data-autofocus
          aria-label="Title"
          placeholder="Add a title"
          maxLength={160}
          value={form.title}
          onChange={(typed) => change({ ...form, title: typed.target.value })}
          className="w-full border-b-2 border-(--cal-line) bg-transparent pb-2 text-2xl text-(--cal-ink) placeholder:text-(--cal-dim) focus:border-(--cal-accent) focus:outline-none"
        />
        {problem && <Notice>{problem}</Notice>}
        {event?.recurrence && (
          <p className="text-sm text-(--cal-dim)">
            Changes apply to every repeat of this event.
          </p>
        )}
        <EventFields
          plan={plan}
          snapshot={snapshot}
          me={me}
          live={live}
          calendars={planning.calendars}
          onChange={change}
        />
      </form>
    </Dialog>
  );
}
