/** Small helpers that the calendar and the guests' page share. */

export function isPageHidden(): boolean {
  return typeof document !== "undefined" && document.hidden;
}
