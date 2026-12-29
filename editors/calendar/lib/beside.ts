type Box = Pick<DOMRect, "left" | "right" | "top" | "bottom">;
type Point = { clientX: number; clientY: number };

/** Whether a press lands beside the box, on the page that shows around it. */
export function isBeside(box: Box, at: Point): boolean {
  return (
    at.clientX < box.left ||
    at.clientX > box.right ||
    at.clientY < box.top ||
    at.clientY > box.bottom
  );
}
