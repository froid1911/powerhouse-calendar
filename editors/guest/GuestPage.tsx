/** The page of somebody who came with a link and has no account. */
import { useEffect, useState, useSyncExternalStore } from "react";
import { isPageHidden } from "../calendar/lib/page.js";
import { Spinner } from "../calendar/components/ui.js";
import type { After } from "./lib/clock.js";
import type { Devices, Keep } from "./lib/keep.js";
import { messageOfView, PROBLEMS, tabTitle } from "./lib/words.js";
import type { Visit } from "./lib/visit.js";
import { Door, MessagePage } from "./Door.js";
import { GuestCall } from "./GuestCall.js";
import { Invitation } from "./Invitation.js";

const onVisibility = (listener: () => void) => {
  document.addEventListener("visibilitychange", listener);
  return () => document.removeEventListener("visibilitychange", listener);
};

export function GuestPage({
  visit,
  url,
  keep,
  after,
}: {
  visit: Visit;
  /** The whole guest link. */
  url: string;
  keep: Keep;
  after: After;
}) {
  const state = useSyncExternalStore(visit.subscribe, visit.get);
  const { view, mine, isOffline } = state;
  const [kept] = useState(keep.name);
  const [typed, setName] = useState<string | null>(null);
  const name = typed ?? mine?.name ?? kept;
  /** A reload of the call has no door to choose them at. */
  const [devices, setDevices] = useState<Devices>(
    () => keep.call() ?? { micOn: false, cameraOn: false },
  );

  const title = tabTitle(
    view,
    useSyncExternalStore(onVisibility, isPageHidden),
  );
  useEffect(() => {
    document.title = title;
  }, [title]);

  if (view.at === "call")
    return (
      <div className="cal-app cal-stage fixed inset-0">
        <GuestCall
          visit={visit}
          keep={keep}
          after={after}
          card={view.card}
          room={view.room}
          devices={devices}
          onDevices={setDevices}
        />
      </div>
    );

  const message = messageOfView(view);
  return (
    <div className="cal-app min-h-dvh bg-(--cal-canvas)">
      {view.at === "loading" ? (
        <main className="grid min-h-dvh place-items-center p-6">
          <Spinner
            label={
              isOffline ? "No connection. Trying again…" : "Opening the call…"
            }
          />
        </main>
      ) : message ? (
        <MessagePage
          key={message.title}
          message={message}
          card={"card" in view ? view.card : null}
          asking={state.asking}
          problem={state.problem && PROBLEMS[state.problem]}
          onAction={(action) => {
            if (action === "enter") visit.enter();
            else void visit.ask(name);
          }}
        />
      ) : view.at === "invited" ? (
        <Invitation
          visit={visit}
          state={state}
          card={view.card}
          url={url}
          name={name}
          setName={setName}
        />
      ) : (
        <Door
          visit={visit}
          state={state}
          name={name}
          setName={setName}
          onDevices={setDevices}
        />
      )}
    </div>
  );
}
