/** One line of the list of guests, for somebody without an account. */
import { useState } from "react";
import type { GuestAnswer } from "../lib/api.js";
import { ANSWER_TEXT } from "../lib/answers.js";
import { SAME_NAME } from "../lib/guests.js";
import { Avatar, GuestMark, IconButton } from "./ui.js";

export function GuestAnswerLine({
  answer,
  onRemove,
}: {
  answer: GuestAnswer;
  /** Null for whoever may not edit the event. */
  onRemove: ((answer: GuestAnswer) => Promise<void>) | null;
}) {
  const [isBusy, setBusy] = useState(false);
  const { id, name, sameName, isOld } = answer;
  return (
    <li className="flex items-center gap-3">
      <Avatar id={id} name={name} className="size-7 text-[11px]" />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="truncate" title={name}>
            {name}
          </span>
          <GuestMark />
        </span>
        {isOld && (
          <span className="block text-xs text-(--cal-dim)">
            Answered for the old time
          </span>
        )}
        {sameName && (
          <span className="block text-xs text-(--cal-danger)">{SAME_NAME}</span>
        )}
      </span>
      <span className="text-xs text-(--cal-dim)">
        {ANSWER_TEXT[answer.answer]}
      </span>
      {onRemove && (
        <IconButton
          icon="close"
          label={"Remove the answer of " + name}
          className="-my-1.5 -mr-2 size-9! text-sm"
          aria-disabled={isBusy}
          onClick={() => {
            if (isBusy) return;
            setBusy(true);
            void onRemove(answer).then(() => setBusy(false));
          }}
        />
      )}
    </li>
  );
}
