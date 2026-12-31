import { expect, it } from "vitest";
import { edgeSpeed, moved, revealed } from "./mark.js";

const at = (time: string) => new Date(`2027-01-06T${time}`);
const range = { start: at("10:00"), end: at("11:00") };
const from = { day: 2, minute: 620 };
const times = ({ start, end }: { start: Date; end: Date }) =>
  [start, end].map(
    (date) =>
      `${date.getDate()} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`,
  );

it("moves by quarters of an hour and by days, and stays within the day", () => {
  expect(
    times(moved("move", range, from, { day: 4, minute: 620 + 37 })),
  ).toEqual(["8 10:30", "8 11:30"]);
  expect(times(moved("move", range, from, { day: 2, minute: 0 }))).toEqual([
    "6 00:00",
    "6 01:00",
  ]);
  expect(times(moved("move", range, from, { day: 2, minute: 1900 }))).toEqual([
    "6 23:00",
    "7 00:00",
  ]);
});

it("moves what goes past midnight without pushing it back", () => {
  const night = { start: at("22:00"), end: new Date("2027-01-07T02:00") };
  expect(
    times(moved("move", night, from, { day: 2, minute: 620 + 15 })),
  ).toEqual(["6 22:15", "7 02:15"]);
  expect(
    times(moved("end", night, from, { day: 2, minute: 620 + 30 })),
  ).toEqual(["6 22:00", "7 02:30"]);
});

it("makes it longer or shorter by its ends, never less than a quarter", () => {
  expect(times(moved("end", range, from, { day: 5, minute: 710 }))).toEqual([
    "6 10:00",
    "6 12:30",
  ]);
  expect(times(moved("end", range, from, { day: 2, minute: 100 }))).toEqual([
    "6 10:00",
    "6 10:15",
  ]);
  expect(times(moved("start", range, from, { day: 2, minute: 900 }))).toEqual([
    "6 10:45",
    "6 11:00",
  ]);
  expect(times(moved("start", range, from, { day: 2, minute: 590 }))).toEqual([
    "6 09:30",
    "6 11:00",
  ]);
});

it("scrolls near the edges, faster the nearer", () => {
  expect(edgeSpeed(300, 100, 700)).toBe(0);
  expect(edgeSpeed(130, 100, 700)).toBeLessThan(0);
  expect(edgeSpeed(690, 100, 700)).toBeGreaterThan(edgeSpeed(660, 100, 700));
  expect(edgeSpeed(5000, 100, 700)).toBe(9);
});

it("brings a mark out from under the card, and leaves it where it's seen", () => {
  const view = { top: 400, height: 600, covered: 200 };
  expect(revealed({ top: 500, bottom: 550 }, view)).toBeNull();
  expect(revealed({ top: 850, bottom: 900 }, view)).toBe(524);
  expect(revealed({ top: 390, bottom: 440 }, view)).toBe(366);
});
