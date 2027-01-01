import { useRef, useState } from "react";
import { plainError } from "../../lib/plain-error.js";
import type { Mine } from "../../lib/private/use-private-calendar.js";
import { Button } from "../ui.js";

const count = (events: number) =>
  events === 1 ? "1 event" : `${events} events`;

/** What to say of a copy that was brought in. */
export function broughtIn(added: number, unreadable: number): string {
  const said =
    added === 0
      ? "Everything in this copy is here already."
      : `${count(added)} brought in.`;
  return unreadable === 0
    ? said
    : `${said} ${count(unreadable)} in the file couldn't be read.`;
}

/** A button that takes a file from “Save a copy”. */
export function BringInCopy({
  mine,
  className,
  onSaid,
}: {
  mine: Mine;
  className?: string;
  onSaid: (text: string, isProblem: boolean) => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  const [isBusy, setBusy] = useState(false);

  async function take(file: File) {
    setBusy(true);
    const fail = (text: string) => onSaid(text, true);
    try {
      const { readCopyFile } = await import("../../lib/private/copy-file.js");
      const { events, unreadable } = await readCopyFile(file);
      const added = await mine.bringIn(events, fail);
      if (added !== null) onSaid(broughtIn(added, unreadable), false);
    } catch (cause) {
      fail(plainError(cause, "read this file"));
    }
    setBusy(false);
  }

  return (
    <>
      <input
        ref={field}
        type="file"
        accept=".json,application/json"
        aria-label="A copy of a private calendar"
        className="hidden"
        onChange={({ target }) => {
          const file = target.files?.[0];
          // The same file can be chosen again.
          target.value = "";
          if (file) void take(file);
        }}
      />
      <Button
        className={className}
        disabled={isBusy}
        onClick={() => field.current?.click()}
      >
        {isBusy ? "Bringing it in…" : "Bring in a copy"}
      </Button>
    </>
  );
}
