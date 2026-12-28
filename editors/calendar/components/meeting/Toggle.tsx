export function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-4">
      <span className="flex-1">
        {label}
        {hint && <span className="block text-xs text-(--cal-dim)">{hint}</span>}
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(change) => onChange(change.target.checked)}
        className="relative h-6 w-11 shrink-0 cursor-pointer appearance-none rounded-full bg-(--cal-hover) transition before:absolute before:top-1 before:left-1 before:size-4 before:rounded-full before:bg-(--cal-ink) before:transition checked:bg-(--cal-accent)! checked:before:translate-x-5 checked:before:bg-(--cal-on-accent)!"
      />
    </label>
  );
}
