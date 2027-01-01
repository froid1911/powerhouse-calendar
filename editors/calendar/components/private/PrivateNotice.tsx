import { useState } from "react";
import type { Mine } from "../../lib/private/use-private-calendar.js";
import { Button, IconButton } from "../ui.js";
import { BringInCopy } from "./BringInCopy.js";

/**
 * Above the calendar when somebody's private one can't be read, so that nobody
 * takes it for an empty one. The settings say it too.
 */
export function PrivateNotice({
  mine,
  notify,
}: {
  mine: Mine;
  notify: (message: string, type?: "success" | "error") => void;
}) {
  const [isClosed, setClosed] = useState(false);
  if (isClosed || mine.status !== "damaged") return null;
  return (
    <div
      role="alert"
      className="mx-4 mb-3 flex shrink-0 flex-wrap items-center gap-2 rounded-2xl bg-(--cal-soft) py-2 pr-2 pl-5 text-sm text-(--cal-on-soft)"
    >
      <span className="mr-auto py-1">{mine.error}</span>
      <BringInCopy
        mine={mine}
        className="h-9"
        onSaid={(text, isProblem) =>
          notify(text, isProblem ? "error" : "success")
        }
      />
      <Button variant="primary" className="h-9" onClick={mine.remove}>
        Start a new one
      </Button>
      <IconButton icon="close" label="Close" onClick={() => setClosed(true)} />
    </div>
  );
}
