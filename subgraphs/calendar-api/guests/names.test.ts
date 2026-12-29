import { describe, expect, it } from "vitest";
import {
  cleanName,
  cleanText,
  forGuests,
  freeName,
  isLike,
  memberName,
} from "./names.js";

describe("a name that somebody types", () => {
  it.each([
    ["  Anna   Lee ", "Anna Lee"],
    ["Anna\u202egnihtemos", "Annagnihtemos"],
    ["An\u0000na\u200b\n", "Anna"],
    ["<img src=x>", "<img src=x>"],
    ["Zoë 🎉", "Zoë 🎉"],
    ["李小龙", "李小龙"],
    [`Z${"\u0301".repeat(50)}`, "Z\u0301\u0301"],
    ["a".repeat(100), "a".repeat(40)],
    ["🎉".repeat(100), "🎉".repeat(40)],
  ])("%j becomes %j", (typed, shown) => {
    expect(cleanName(typed)).toBe(shown);
  });

  it.each([
    "",
    "   ",
    "\u200b\u2060",
    "\u3164",
    "\u2800",
    "\u0301",
    null,
    undefined,
    7,
    {},
    ["Anna"],
  ])("%j is none", (typed) => {
    expect(cleanName(typed)).toBeNull();
  });

  it("gets a number when it is taken", () => {
    expect(freeName("Anna", [])).toBe("Anna");
    expect(freeName("anna", ["Anna"])).toBe("anna 2");
    expect(freeName("Anna", ["Anna", "Anna 2"])).toBe("Anna 3");
  });

  it.each([
    ["frank", "Frank Miller", true],
    ["Frank Miller", "Frank", true],
    ["Olive M.", "Olive", true],
    ["Olive M.", "Olive Miller", true],
    ["Olive (Powerhouse)", "Olive", true],
    ["Olive – host", "Olive", true],
    ["Miller, Olive (Powerhouse)", "Olive Miller", true],
    ["Olive Smith", "Olive Miller", false],
    ["Olive S.", "Olive Miller", false],
    ["O. M.", "Olive Miller", false],
    ["Anna", "🎉", false],
    ["Fr\u0430nk", "Frank", true],
    ["Fránk", "Frank", true],
    ["Frank.Miller", "Frank Miller", true],
    ["Franklin", "Frank", false],
    ["🎉", "Frank", false],
  ])("%s could be taken for %s: %s", (guest, member, is) => {
    expect(isLike(guest, member)).toBe(is);
  });
});

it("shows guests no address in the team's words", () => {
  const wallet = `0x${"aB".repeat(20)}`;
  expect(forGuests(`Call ${wallet} or bob@acme.com now`)).toBe(
    "Call … or … now",
  );
  expect(memberName(wallet)).toBe("Member");
  expect(memberName("Mel")).toBe("Mel");
});

describe("a message that somebody types", () => {
  it.each([
    ["  Hello\r\nthere ", "Hello\nthere"],
    ["a\tb\u0000c", "a bc"],
    ["one\n\n\n\n\ntwo", "one\n\ntwo"],
    ["abc\u202edef\u2066", "abcdef"],
    ["\ud800x", "x"],
    // A family, held together by invisible signs, and a flag.
    ["👩‍👩‍👧 🏳️‍🌈", "👩‍👩‍👧 🏳️‍🌈"],
    ["<img src=x onerror=y>", "<img src=x onerror=y>"],
    ["नमस्ते שלום", "नमस्ते שלום"],
    [`Z${"\u0301".repeat(50)}`, `Z${"\u0301".repeat(4)}`],
  ])("%j becomes %j", (typed, text) => {
    expect(cleanText(typed)).toEqual({ text });
  });
});
