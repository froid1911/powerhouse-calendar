import { useState } from "react";
import { downloadFile } from "../../lib/invite.js";
import { plainError } from "../../lib/plain-error.js";
import { dateKey } from "../../lib/schedule.js";
import type { Mine } from "../../lib/private/use-private-calendar.js";
import { Button, Notice } from "../ui.js";
import { BringInCopy } from "./BringInCopy.js";

type Said = { text: string; isProblem: boolean };

/** In the settings: where the private calendar is, and how to keep it safe. */
export function PrivateSection({ mine }: { mine: Mine }) {
  const [said, setSaid] = useState<Said>();
  const [isAsking, setAsking] = useState(false);
  const { status, events, isMade } = mine;
  if (status === "off") return null;

  async function saveCopy() {
    try {
      const { makeCopy } = await import("../../lib/private/copy-file.js");
      const file = new Blob([makeCopy(events)], { type: "application/json" });
      downloadFile(`private-calendar-${dateKey(new Date())}.json`, file);
      setSaid({ text: "Copy saved to your downloads.", isProblem: false });
    } catch (cause) {
      setSaid({ text: plainError(cause, "save a copy"), isProblem: true });
    }
  }

  function remove() {
    setAsking(false);
    mine.remove();
    setSaid({ text: "Private calendar deleted.", isProblem: false });
  }

  return (
    <section>
      <h3 className="mb-2 font-medium">Private calendar</h3>
      <div className="space-y-3 text-sm">
        <p className="text-(--cal-dim)">
          It's kept only in this browser, on this device. Nobody else here sees
          it, and it isn't on your other devices.
        </p>
        <p className="text-(--cal-dim)">
          Clearing this browser's data removes it, so save a copy now and then.
          On a shared computer, others who use this browser could read it.
        </p>
        {mine.error && <Notice>{mine.error}</Notice>}
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={events.length === 0}
            onClick={() => void saveCopy()}
          >
            Save a copy
          </Button>
          <BringInCopy
            mine={mine}
            onSaid={(text, isProblem) => setSaid({ text, isProblem })}
          />
          {status === "damaged" ? (
            <Button onClick={mine.remove}>Start a new one</Button>
          ) : (
            isMade && (
              <Button
                variant="danger"
                disabled={isAsking}
                onClick={() => setAsking(true)}
              >
                Delete private calendar
              </Button>
            )
          )}
        </div>
        {isAsking && (
          <div role="alert" className="rounded-2xl bg-(--cal-hover) p-4">
            <p>
              Delete your private calendar and everything in it? You can't undo
              this.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                variant="danger"
                className="border border-(--cal-line)"
                onClick={remove}
              >
                Delete it
              </Button>
              <Button onClick={() => setAsking(false)}>Keep it</Button>
            </div>
          </div>
        )}
        <div role="status">
          {said &&
            (said.isProblem ? (
              <Notice>{said.text}</Notice>
            ) : (
              <p className="rounded-lg bg-(--cal-soft) px-3 py-2 text-(--cal-on-soft)">
                {said.text}
              </p>
            ))}
        </div>
      </div>
    </section>
  );
}
