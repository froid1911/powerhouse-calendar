import { describe, expect, it } from "vitest";
import { addressOf, Pace } from "./pace.js";

describe("limits", () => {
  it("let so many through within a time, for each one alone", () => {
    const pace = new Pace(2, 1000);
    expect([0, 1, 2].map((at) => pace.allows("a", at))).toEqual([
      true,
      true,
      false,
    ]);
    expect(pace.allows("b", 2)).toBe(true);
    expect(pace.allows("a", 1001)).toBe(true);
  });

  it.each([
    ["9.9.9.9, 1.2.3.4", "1.2.3.4"],
    ["::ffff:1.2.3.4", "1.2.3.4"],
    ["2001:db8:1:2:3:4:5:6", "2001:db8:1:2"],
    ["2001:DB8:1:2::9", "2001:db8:1:2"],
    ["2001:db8::1", "2001:db8:0:0"],
    ["::1", "0:0:0:0"],
    ["", null],
  ])("take %j for %j", (header, address) => {
    expect(addressOf(new Headers({ "x-forwarded-for": header }))).toBe(address);
  });

  it("do without an address when no proxy tells one", () => {
    expect(addressOf(new Headers())).toBeNull();
  });
});
