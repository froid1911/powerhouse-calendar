/** Small helpers that the calendar and the guests' page share. */

export function isPageHidden(): boolean {
  return typeof document !== "undefined" && document.hidden;
}

export const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : "Something went wrong. Try again.";
