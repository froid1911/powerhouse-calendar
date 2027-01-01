import { showCalendar, type Shown } from "../../lib/private/calendars.js";
import type { Mine } from "../../lib/private/use-private-calendar.js";
import { Icon } from "../icons.js";

/** In the sidebar: which calendars there are, and whether they are shown. */
export function Calendars({
  name,
  shown,
  mine,
}: {
  /** Of the calendar that everybody here sees. */
  name: string;
  shown: Shown;
  mine: Mine;
}) {
  return (
    <section>
      <h2 className="mb-1.5 px-2 text-sm font-medium">Calendars</h2>
      <Row
        hue=""
        name={name}
        about="Everyone here sees it"
        isShown={shown.shared}
        onShow={(isShown) => showCalendar("shared", isShown)}
      />
      {mine.status !== "off" && (
        <Row
          hue="private"
          name="Private"
          about="Only on this device"
          isLocked
          isShown={shown.private}
          onShow={(isShown) => showCalendar("private", isShown)}
        />
      )}
    </section>
  );
}

function Row({
  hue,
  name,
  about,
  isLocked = false,
  isShown,
  onShow,
}: {
  hue: string;
  name: string;
  about: string;
  isLocked?: boolean;
  isShown: boolean;
  onShow: (isShown: boolean) => void;
}) {
  return (
    <label
      data-hue={hue}
      className="flex min-h-11 items-center gap-3 rounded-xl px-2 py-1 text-sm cursor-pointer hover:bg-(--cal-hover)"
    >
      <span className="grid w-7 shrink-0 place-items-center">
        <input
          type="checkbox"
          className="size-4 accent-(--hue)"
          checked={isShown}
          onChange={(change) => onShow(change.target.checked)}
        />
      </span>
      <span className="min-w-0">
        <span className="flex items-center gap-1">
          {isLocked && <Icon name="lock" className="text-base" />}
          <span className="truncate">{name}</span>
        </span>
        <span className="block truncate text-xs text-(--cal-dim)">{about}</span>
      </span>
    </label>
  );
}
