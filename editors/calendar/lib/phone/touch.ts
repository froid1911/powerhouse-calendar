/** What fingers mean on the calendar of a phone. Nothing here draws. */

/** Movement up to here is a finger's tremble, in pixels. */
const SLOP = 10;
/** Swipes to the right from here on the left open the sidebar, in pixels. */
export const EDGE = 64;
/** How far such a swipe goes until the sidebar opens. */
export const EDGE_SWIPE = 56;
/** Faster than this is a flick, in pixels a millisecond. */
const FLICK = 0.35;

export type Move = "side" | "up" | null;

/** Which way a finger goes, once it is more than a tremble. */
export function wayOf(dx: number, dy: number): Move {
  if (Math.max(Math.abs(dx), Math.abs(dy)) <= SLOP) return null;
  return Math.abs(dx) > Math.abs(dy) * 1.2 ? "side" : "up";
}

/**
 * The page that lies there when a swipe ends: the last, this or the next.
 * `moved` is how far the finger went, not the page: in quick swipes that is
 * still on its way.
 */
export function landing(
  moved: number,
  speed: number,
  width: number,
): -1 | 0 | 1 {
  if (Math.abs(speed) > FLICK && Math.sign(speed) === Math.sign(moved))
    return moved > 0 ? -1 : 1;
  // Turned round at the end, it goes back.
  if (Math.abs(speed) > FLICK || Math.abs(moved) < width * 0.35) return 0;
  return moved > 0 ? -1 : 1;
}

/** How high an hour may be: from the whole day in sight to minutes apart. */
export const HOUR_MAX = 160;
export const hourMin = (height: number) =>
  Math.min(52, Math.max(22, height / 24));

export type Pinch = {
  /** The height of an hour as it began. */
  hour: number;
  /** The fingers' distance as they began. */
  distance: number;
  /** The hour between the fingers, which stays there. */
  focus: number;
};

export function pinched(
  { hour, distance, focus }: Pinch,
  now: { distance: number; y: number },
  low: number,
): { hour: number; scrollTop: number } {
  const next = Math.min(
    HOUR_MAX,
    Math.max(low, (hour * now.distance) / Math.max(1, distance)),
  );
  return { hour: next, scrollTop: Math.max(0, focus * next - now.y) };
}

/** The speed of a finger over its last moments, in pixels a millisecond. */
export function speedometer() {
  let points: Array<{ at: number; to: number }> = [];
  return {
    reset: () => void (points = []),
    add(to: number, at: number) {
      points = [...points.filter((point) => at - point.at < 100), { at, to }];
    },
    speed(at: number) {
      const [first] = points;
      const last = points.at(-1);
      // A finger that rested before it was lifted doesn't flick.
      if (!first || !last || at - last.at > 60 || last.at === first.at)
        return 0;
      return (last.to - first.to) / (last.at - first.at);
    },
  };
}
