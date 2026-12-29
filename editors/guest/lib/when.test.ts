import { expect, it } from "vitest";
import { opens, when } from "./when.js";

const now = new Date(2027, 2, 2, 12, 0);
const at = (day: number, hour: number, year = 2027) =>
  new Date(year, 2, day, hour, 0).toISOString();
const card = (
  startsAt: string | null,
  endsAt: string | null,
  allDay = false,
) => ({
  ...{ title: "Planning", startsAt, endsAt, allDay },
});

it("says the day as one would, and the time of this place", () => {
  expect(when(card(at(2, 15), at(2, 16)), now)).toMatch(/^Today, .+ – .+/);
  expect(when(card(at(3, 9), null), now)).toMatch(/^Tomorrow, /);
  expect(when(card(at(5, 9), at(5, 10)), now)).toMatch(/^Friday, .*5/);
  expect(when(card(at(5, 9, 2028), null), now)).toContain("2028");
  expect(when(card(at(2, 23), at(3, 1)), now)).toMatch(/^Tue, .+ – Wed, /);
  expect(when(card(null, null), now)).toBeNull();
});

it("shows the dates of an all-day event, wherever one is", () => {
  const days = (from: string, to: string) =>
    when(card(`${from}T00:00:00.000Z`, `${to}T00:00:00.000Z`, true), now);
  expect(days("2027-03-02", "2027-03-03")).toBe("Today");
  expect(days("2027-03-03", "2027-03-04")).toBe("Tomorrow");
  expect(days("2027-03-04", "2027-03-06")).toMatch(/^Thu.* – Fri/);
});

it("says that the same link opens the call, and from when on", () => {
  const later = opens(card(at(4, 15), at(4, 16)), now);
  expect(later).toMatch(
    /^Open this same link on the day\. You can ask to join from (14:30|2:30.PM)\./,
  );
  expect(opens(card(at(2, 15), at(2, 16)), now)).toMatch(
    /^Open .+ later today/,
  );
  expect(opens(card(at(4, 9), at(4, 10)), now)).toMatch(/from 0?8:30/);
  expect(opens(card(at(4, 0), at(4, 1)), now)).toContain("from tomorrow, ");
});

it("names no hour for an all-day meeting", () => {
  expect(opens(card(at(9, 0), null, true), now)).toBe(
    "Open this same link on the day.",
  );
});
