/** The hours of a day outside the working hours, a little darker. */
export function OffHours({
  hours,
  size,
}: {
  hours: Array<{ start: number; end: number }>;
  /** The height of so many minutes, for CSS. */
  size: (minutes: number) => string;
}) {
  const gaps: Array<{ start: number; end: number }> = [];
  let from = 0;
  for (const range of [...hours].sort((a, b) => a.start - b.start)) {
    if (range.start > from)
      gaps.push({ start: from, end: Math.min(range.start, 1440) });
    from = Math.max(from, range.end);
  }
  if (from < 1440) gaps.push({ start: from, end: 1440 });
  return gaps.map((gap) => (
    <div
      key={gap.start}
      className="pointer-events-none absolute inset-x-0 bg-(--cal-off)"
      style={{ top: size(gap.start), height: size(gap.end - gap.start) }}
    />
  ));
}
