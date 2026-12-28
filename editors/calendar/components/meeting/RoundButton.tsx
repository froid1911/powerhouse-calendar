import type { ButtonHTMLAttributes } from "react";
import { Icon, type IconName } from "../icons.js";

/** A call control. `off` marks a muted device, `on` an active feature. */
export function RoundButton({
  icon,
  label,
  off = false,
  on = false,
  badge,
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: IconName;
  label: string;
  off?: boolean;
  on?: boolean;
  badge?: number;
}) {
  const look = off
    ? "rounded-2xl bg-[#f3b8b2] text-[#5c1410] hover:bg-[#f7c9c4]!"
    : on
      ? "rounded-2xl bg-(--cal-accent) text-(--cal-on-accent) hover:brightness-110"
      : "rounded-full bg-(--cal-raised) text-(--cal-ink) hover:bg-(--cal-hover)!";
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`relative grid h-12 w-13 max-sm:w-11! shrink-0 place-items-center text-[1.4rem] transition-all disabled:opacity-40 ${look} ${className}`}
      {...props}
    >
      <Icon name={icon} className="" />
      {badge ? (
        <span className="absolute -top-1 -right-1 grid h-5 min-w-5 place-items-center rounded-full bg-(--cal-accent) px-1 text-[11px] font-semibold text-(--cal-on-accent)">
          {badge}
        </span>
      ) : null}
    </button>
  );
}
