import { expect, it } from "vitest";
import { isBeside } from "./beside.js";

const box = { left: 100, right: 500, top: 50, bottom: 350 };

it("tells a press beside a dialog from one on it", () => {
  expect(isBeside(box, { clientX: 99, clientY: 200 })).toBe(true);
  expect(isBeside(box, { clientX: 501, clientY: 200 })).toBe(true);
  expect(isBeside(box, { clientX: 300, clientY: 49 })).toBe(true);
  expect(isBeside(box, { clientX: 300, clientY: 351 })).toBe(true);
  expect(isBeside(box, { clientX: 300, clientY: 200 })).toBe(false);
  expect(isBeside(box, { clientX: 100, clientY: 50 })).toBe(false);
});
