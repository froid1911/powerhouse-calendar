/** The meeting's link for people without an account. */
import { useEffect, useState } from "react";
import type { GuestLinkControls } from "../lib/use-guest-link.js";
import { Button } from "./ui.js";

export function GuestLink({
  controls,
  me,
  isShown = false,
}: {
  controls: GuestLinkControls;
  me: string;
  /** The link itself, too, for a browser that copies nothing. */
  isShown?: boolean;
}) {
  const { link, load, copy, stop } = controls;
  useEffect(load, [load]);
  const [isAsking, setAsking] = useState(false);
  const [isBusy, setBusy] = useState(false);

  const during = async (task: () => Promise<unknown>) => {
    if (isBusy) return;
    setBusy(true);
    await task();
    setBusy(false);
  };

  if (link && isAsking)
    return (
      <div role="alert" className="rounded-2xl bg-(--cal-hover) p-4 text-sm">
        <p>
          Stop the guest link? It won't work for anybody any more, and guests
          who are in the call have to leave.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            variant="danger"
            className="border border-(--cal-line)"
            aria-disabled={isBusy}
            onClick={() =>
              void during(async () => {
                if (await stop()) setAsking(false);
              })
            }
          >
            Stop the link
          </Button>
          <Button autoFocus onClick={() => setAsking(false)}>
            Keep it
          </Button>
        </div>
      </div>
    );

  return (
    <div>
      {isShown && link && (
        <p className="mb-2 truncate text-(--cal-dim) select-all">{link.url}</p>
      )}
      <Button
        icon="copy"
        aria-disabled={isBusy}
        onClick={() => void during(copy)}
      >
        Copy guest link
      </Button>
      <p className="mt-1.5 text-xs text-(--cal-dim)">
        Guests need no account. Somebody in the call lets them in.
        {link && (
          <span className="flex flex-wrap items-center gap-x-1">
            Made by {link.madeBy === me ? "you" : link.madeByName || "a member"}
            <button
              type="button"
              aria-label="Stop the guest link"
              className="-my-1 min-h-8 rounded px-1.5 font-medium text-(--cal-danger) underline-offset-2 hover:underline"
              onClick={() => setAsking(true)}
            >
              Stop
            </button>
          </span>
        )}
      </p>
    </div>
  );
}
