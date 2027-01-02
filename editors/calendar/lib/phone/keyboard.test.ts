/** What an iPhone needs of the calendar: of a field that moves, and of headings. */
import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { onPressMovingField } from "./keyboard.js";

afterEach(() => vi.unstubAllGlobals());

it("gives the title of the small card the keyboard itself, only on an iPhone", () => {
  const press = { preventDefault: vi.fn() };
  const write = vi.fn();
  // Not every browser knows CSS.supports.
  onPressMovingField(press, write);
  vi.stubGlobal("CSS", { supports: () => false });
  onPressMovingField(press, write);
  expect(press.preventDefault).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
  vi.stubGlobal("CSS", {
    supports: (name: string) => name === "-webkit-touch-callout",
  });
  onPressMovingField(press, write);
  expect(press.preventDefault).toHaveBeenCalledOnce();
  expect(write).toHaveBeenCalledOnce();
});

it("keeps what is at the top of a phone sharp on an iPhone, and changes nothing elsewhere", () => {
  const read = (file: string) =>
    readFileSync(new URL(`../../${file}`, import.meta.url), "utf-8");
  for (const file of [
    "components/phone/PhoneCalendar.tsx",
    "components/phone/PlanSheet.tsx",
    "components/EventCard.tsx",
  ])
    expect(read(file).split("cal-head "), file).toHaveLength(2);
  const style = read("calendar.css").replace(/\s+/g, " ");
  const [before, inside] = style.split(
    "@supports (-webkit-touch-callout: none) { .cal-head {",
  );
  expect(before).not.toContain(".cal-head");
  expect(inside).toMatch(/^ position: sticky; top: 0;/);
});
