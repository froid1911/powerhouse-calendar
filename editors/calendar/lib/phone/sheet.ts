/** Where a sheet that was pulled comes to rest. */

export type Stage = "full" | "card" | "strip";

/** Faster than this it goes on to the next place, in pixels a millisecond. */
const FLICK = 0.35;

/** `y` is how far the sheet is pulled down, of its `height`. */
export function landingStage(
  y: number,
  speed: number,
  height: number,
  card: number,
  strip: number,
): Stage | "gone" {
  const places: Array<{ at: number; stage: Stage | "gone" }> = [
    { at: 0, stage: "full" },
    { at: height - card, stage: "card" },
    { at: height - strip, stage: "strip" },
    { at: height, stage: "gone" },
  ];
  if (speed < -FLICK)
    return places.findLast(({ at }) => at < y)?.stage ?? "full";
  if (speed > FLICK) return places.find(({ at }) => at > y)?.stage ?? "gone";
  let near = places[0];
  for (const place of places)
    if (Math.abs(place.at - y) < Math.abs(near.at - y)) near = place;
  return near.stage;
}
