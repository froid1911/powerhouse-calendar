import { useEffect, useState } from "react";
import { copyText } from "../../lib/copy.js";
import { Button, Input } from "../ui.js";

const HINT =
  "Send it to anyone in this calendar. They can join, but don't see your event.";
const FAILED = "We couldn't copy it. Select the link and copy it yourself.";

/** The link of a private event's meeting room, to send as soon as it is there. */
export function RoomLink({ link }: { link: string }) {
  // Said here: a message of the page would lie behind the open form.
  const [outcome, setOutcome] = useState<"copied" | "failed" | null>(null);
  useEffect(() => {
    if (outcome !== "copied") return;
    const timer = setTimeout(() => setOutcome(null), 2500);
    return () => clearTimeout(timer);
  }, [outcome]);
  return (
    <div className="mt-2 space-y-1.5">
      <div className="flex gap-2">
        <Input
          readOnly
          aria-label="Link of the meeting"
          value={link}
          onFocus={(focused) => focused.target.select()}
        />
        <Button
          icon={outcome === "copied" ? "check" : "copy"}
          className="w-32 shrink-0 px-0!"
          onClick={() =>
            void copyText(link).then(
              () => setOutcome("copied"),
              () => setOutcome("failed"),
            )
          }
        >
          <span aria-live="polite">
            {outcome === "copied" ? "Copied" : "Copy link"}
          </span>
        </Button>
      </div>
      <p role="status" className="text-sm text-(--cal-dim)">
        {outcome === "failed" ? FAILED : HINT}
      </p>
    </div>
  );
}
