import { useEffect, useEffectEvent, useRef, type ReactNode } from "react";
import { entryWhen } from "../lib/schedule.js";
import { useLeaving, useLast } from "../lib/phone/leaving.js";
import type { Plan, Planning } from "../lib/use-plan.js";
import { Icon } from "./icons.js";
import { Avatar, Button, IconButton } from "./ui.js";

/** "Thursday 31 December, 14:00 – 14:30" */
export const planWhen = ({ form, range }: Plan) =>
  entryWhen({ ...range, allDay: form.allDay });

/** The time and the guests, each of which opens the whole form. */
export function PlanSummary({
  plan,
  me,
  onOpen,
}: {
  plan: Plan;
  me: string;
  onOpen: () => void;
}) {
  const others = plan.form.guests.filter((guest) => guest.id !== me);
  const line = (icon: ReactNode, text: string, isDim = false) => (
    <button
      type="button"
      onClick={onOpen}
      className="flex min-h-11 w-full items-center gap-4 rounded-xl px-2 text-left text-sm hover:bg-(--cal-hover)"
    >
      <span className="grid w-6 shrink-0 place-items-center text-(--cal-dim)">
        {icon}
      </span>
      <span className={`min-w-0 truncate ${isDim ? "text-(--cal-dim)" : ""}`}>
        {text}
      </span>
    </button>
  );
  return (
    <>
      {line(<Icon name="clock" />, planWhen(plan))}
      {others.length > 0
        ? line(
            <Avatar
              id={others[0].id}
              name={others[0].name}
              className="size-6 text-[10px]"
            />,
            others.map((guest) => guest.name).join(", "),
          )
        : line(<Icon name="personAdd" />, "Add people", true)}
    </>
  );
}

/** Asks before something that was typed goes. */
export function PlanAsk({ planning }: { planning: Planning }) {
  return (
    <div role="alert" className="flex min-w-0 flex-1 items-center gap-2">
      <p className="mr-auto min-w-0 truncate pl-2 text-sm font-medium">
        {planning.plan?.event ? "Discard your changes?" : "Discard this event?"}
      </p>
      <Button variant="danger" className="h-9 px-3!" onClick={planning.discard}>
        Discard
      </Button>
      <Button
        variant="soft"
        data-keep=""
        className="h-9 px-4!"
        onClick={planning.keep}
      >
        Keep
      </Button>
    </div>
  );
}

/**
 * On a computer: what is planned, half open from below, for as long as its
 * time is marked in the calendar. The whole form is a click away.
 */
export function PlanCard({ planning, me }: { planning: Planning; me: string }) {
  const isOpen = Boolean(planning.plan && !planning.plan.isFull);
  const phase = useLeaving(isOpen);
  const plan = useLast(planning.plan);
  const card = useRef<HTMLFormElement>(null);
  const title = useRef<HTMLInputElement>(null);
  const isAsking = Boolean(plan?.isAsking);
  const time = `${plan?.range.start.getTime()} ${plan?.range.end.getTime()}`;
  // One writes the title right after the time was marked, or moved.
  useEffect(() => {
    if (!isOpen) return;
    const keep = card.current?.querySelector<HTMLElement>("[data-keep]");
    (keep ?? title.current)?.focus({ preventScroll: true });
  }, [isOpen, plan?.id, isAsking, time]);
  // Also when the focus is in the calendar, as after a press there.
  const onEscape = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.isComposing) return;
    // A dialog over it, such as the settings, is what Escape closes.
    if (!document.querySelector("dialog[open]")) planning.close();
  });
  useEffect(() => {
    if (!isOpen) return;
    const listener = (event: KeyboardEvent) => onEscape(event);
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, [isOpen]);
  if (!phase || !plan) return null;
  const { form } = plan;
  return (
    <form
      ref={card}
      role="dialog"
      aria-label={plan.event ? "Edit event" : "New event"}
      inert={phase === "leaving"}
      onSubmit={(submitted) => {
        submitted.preventDefault();
        void planning.save();
      }}
      className={`cal-card absolute inset-x-0 bottom-0 z-40 mx-auto w-full max-w-lg rounded-t-3xl bg-(--cal-raised) px-3 pb-3 shadow-(--cal-shadow) ${phase === "leaving" ? "cal-leaving" : ""}`}
    >
      <button
        type="button"
        aria-label="Open the whole form"
        title="Open the whole form"
        onClick={planning.open}
        className="group mx-auto grid h-6 w-24 place-items-center"
      >
        <span className="h-1 w-9 rounded-full bg-(--cal-dim)/50 transition group-hover:bg-(--cal-dim)" />
      </button>
      <div className="flex h-10 items-center gap-2">
        {plan.isAsking ? (
          <PlanAsk planning={planning} />
        ) : (
          <>
            <IconButton
              icon="close"
              label="Close"
              className="mr-auto"
              onClick={planning.close}
            />
            <Button variant="plain" onClick={planning.open}>
              More options
            </Button>
            <Button type="submit" variant="primary" disabled={plan.isSaving}>
              {plan.isSaving ? "Saving…" : "Save"}
            </Button>
          </>
        )}
      </div>
      <input
        ref={title}
        aria-label="Title"
        placeholder="Add a title"
        maxLength={160}
        value={form.title}
        onChange={(typed) =>
          planning.change({ ...form, title: typed.target.value })
        }
        className="mt-1 mb-1 w-full bg-transparent py-1.5 pl-12 text-xl text-(--cal-ink) placeholder:text-(--cal-dim) focus:outline-none!"
      />
      <PlanSummary plan={plan} me={me} onOpen={planning.open} />
    </form>
  );
}
