import { callWarnings } from "../../lib/call/call-watch.js";
import { callMedia, type CallState } from "../../lib/livekit.js";
import { Button, IconButton } from "../ui.js";

/** What went wrong with the reader's own sound or picture, and what to do. */
export function CallWarnings({ call }: { call: CallState }) {
  const lines = callWarnings(
    { ...call, phase: call.status, canTalk: true, camera: call.cameraOn },
    !call.micOn,
  );
  return lines.map(({ kind, hint, title, text, action }) => (
    <div
      key={kind ?? "notice"}
      role="status"
      className={`pointer-events-auto flex w-full max-w-lg items-center gap-3 rounded-2xl px-4 py-2.5 text-sm shadow-(--cal-shadow) ${hint ? "bg-(--cal-raised)" : "bg-[#573918] text-white"}`}
    >
      <div className="min-w-0 flex-1">
        {title && <strong className="block font-semibold">{title}</strong>}
        <span className={title ? "text-[13px] opacity-85" : ""}>{text}</span>
      </div>
      {kind && (
        <Button
          variant="primary"
          className="min-h-11 shrink-0"
          onClick={() => callMedia()?.retry(kind)}
        >
          {action}
        </Button>
      )}
      {hint && (
        <IconButton
          icon="close"
          label="Hide"
          onClick={() => callMedia()?.hideMicHint()}
        />
      )}
    </div>
  ));
}
