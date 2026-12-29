/** Guests who ask to join, for whoever is in the call. */
import { useState, type MouseEvent } from "react";
import type { RoomGuest } from "../../lib/api.js";
import { invitationText, knockText, SAME_NAME } from "../../lib/guests.js";
import { Avatar, Button } from "../ui.js";

type Answer = (guestId: string, letIn: boolean) => Promise<boolean>;

/** Below the name: that they were invited, and that a member is called so. */
function About({ guest }: { guest: RoomGuest }) {
  const invited = invitationText(guest);
  return (
    <>
      {invited && (
        <span className="block text-xs [overflow-wrap:anywhere] text-(--cal-dim)">
          {invited}
        </span>
      )}
      {guest.sameName && (
        <span className="block text-xs text-[#f4d07c]">{SAME_NAME}</span>
      )}
    </>
  );
}

/** Both buttons for one guest. They go away with the guest. */
function Answers({ guest, onAnswer }: { guest: RoomGuest; onAnswer: Answer }) {
  const [isBusy, setBusy] = useState(false);
  const press = async (event: MouseEvent<HTMLElement>, letIn: boolean) => {
    if (isBusy) return;
    const home = event.currentTarget.closest<HTMLElement>("[data-focus-home]");
    setBusy(true);
    await onAnswer(guest.id, letIn);
    setBusy(false);
    // With the button gone, the keyboard would begin again at the very top.
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) home?.focus();
    });
  };
  return (
    <span className="flex shrink-0 gap-2">
      <Button
        className="h-11! px-4!"
        aria-label={`Refuse ${guest.name}`}
        aria-disabled={isBusy}
        onClick={(event) => void press(event, false)}
      >
        Refuse
      </Button>
      <Button
        variant="primary"
        className="h-11! px-5!"
        aria-label={`Let ${guest.name} in`}
        aria-disabled={isBusy}
        onClick={(event) => void press(event, true)}
      >
        Let in
      </Button>
    </span>
  );
}

/** Above the pictures and not on them, so that it covers nobody's buttons. */
export function WaitingCard({
  waiting,
  onAnswer,
  onShow,
}: {
  waiting: readonly RoomGuest[];
  onAnswer: Answer;
  /** Opens the list of all who wait. */
  onShow: () => void;
}) {
  const text = knockText(waiting);
  if (!text) return null;
  const [guest] = waiting;
  const isOne = waiting.length === 1;
  return (
    <section
      key={isOne ? guest.id : "several"}
      aria-label="Waiting to join"
      className="cal-pop mx-3 mt-3 flex shrink-0 flex-wrap items-center justify-end gap-x-4 gap-y-2 self-center rounded-2xl bg-(--cal-raised) py-2.5 pr-2.5 pl-4 text-sm shadow-(--cal-shadow) sm:max-w-xl"
    >
      <span className="flex min-w-0 grow items-center gap-3">
        {isOne && (
          <Avatar
            id={guest.id}
            name={guest.name}
            className="size-9 text-xs max-sm:hidden!"
          />
        )}
        <span className="min-w-0">
          <strong className="block font-medium [overflow-wrap:anywhere]">
            {text}
          </strong>
          {isOne && <About guest={guest} />}
        </span>
      </span>
      {isOne ? (
        <Answers guest={guest} onAnswer={onAnswer} />
      ) : (
        <Button variant="primary" className="h-11!" onClick={onShow}>
          Show them
        </Button>
      )}
    </section>
  );
}

/** The first part of the list of people. */
export function WaitingList({
  waiting,
  onAnswer,
}: {
  waiting: readonly RoomGuest[];
  onAnswer: Answer;
}) {
  if (waiting.length === 0) return null;
  return (
    <section aria-label="Waiting to join" className="mb-4">
      <h3 className="px-2 pb-1 text-xs font-medium text-(--cal-dim)">
        Waiting to join
      </h3>
      <ul className="space-y-1">
        {waiting.map((guest) => (
          <li
            key={guest.id}
            className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2 rounded-xl bg-(--cal-raised) p-2.5 text-sm"
          >
            <span className="flex min-w-0 grow items-center gap-3">
              <Avatar
                id={guest.id}
                name={guest.name}
                className="size-9 text-xs"
              />
              <span className="min-w-0 flex-1">
                <span className="block [overflow-wrap:anywhere]">
                  {guest.name}
                </span>
                <About guest={guest} />
              </span>
            </span>
            <Answers guest={guest} onAnswer={onAnswer} />
          </li>
        ))}
      </ul>
    </section>
  );
}
