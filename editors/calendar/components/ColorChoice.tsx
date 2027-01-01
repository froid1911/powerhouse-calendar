import { eventHue } from "../lib/private/calendars.js";
import { Icon } from "./icons.js";

const COLORS = [
  { value: "", label: "Blue" },
  { value: "leaf", label: "Green" },
  { value: "grape", label: "Purple" },
  { value: "coral", label: "Orange" },
  { value: "sun", label: "Yellow" },
  { value: "rose", label: "Pink" },
  { value: "slate", label: "Grey" },
];

/** The colour of an event. A calendar has its own for those that choose none. */
export function ColorChoice({
  value,
  isPrivate,
  onChange,
}: {
  value: string;
  isPrivate: boolean;
  onChange: (color: string) => void;
}) {
  return (
    <div role="radiogroup" aria-label="Colour" className="flex gap-1.5">
      {COLORS.map(({ value: color, label }) => {
        const name = isPrivate && !color ? "Sand" : label;
        return (
          <label
            key={color}
            title={name}
            data-hue={eventHue({ color, isPrivate: isPrivate || undefined })}
            className="grid size-7 cursor-pointer place-items-center rounded-full bg-(--hue) text-(--hue-ink) has-focus-visible:outline-2 has-focus-visible:outline-offset-2"
          >
            <input
              type="radio"
              name="color"
              aria-label={name}
              className="sr-only"
              checked={value === color}
              onChange={() => onChange(color)}
            />
            {value === color && <Icon name="check" className="text-base" />}
          </label>
        );
      })}
    </div>
  );
}
