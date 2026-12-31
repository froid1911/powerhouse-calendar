import { useCallback, useLayoutEffect, useRef } from "react";

/**
 * The same function at every drawing, which does what the latest one does. A
 * `memo` that is given it isn't drawn anew for a new function. Only for what
 * happens later, such as a press: while drawing it would be a step behind.
 */
export function useSteady<Args extends unknown[]>(
  act: (...args: Args) => void,
): (...args: Args) => void {
  const latest = useRef(act);
  useLayoutEffect(() => {
    latest.current = act;
  });
  return useCallback((...args: Args) => latest.current(...args), []);
}
