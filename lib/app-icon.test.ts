import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { APP_ICON_URL, driveIconToSet } from "./app-icon.js";

const svgUrl = (svg: string) => `data:image/svg+xml,${encodeURIComponent(svg)}`;

describe("the calendar's icon", () => {
  it("is the SVG file in assets/brand", () => {
    const file = new URL("../assets/brand/app-icon.svg", import.meta.url);
    expect(APP_ICON_URL).toBe(svgUrl(readFileSync(file, "utf8").trim()));
  });

  it("goes to a drive that has none", () => {
    for (const none of [null, undefined, "", "   "]) {
      expect(driveIconToSet(none)).toBe(APP_ICON_URL);
    }
  });

  it("replaces an earlier version of itself, and leaves the current one", () => {
    const earlier = svgUrl(
      '<svg xmlns="http://www.w3.org/2000/svg" id="powerhouse-calendar-app-icon"><rect width="512" height="512"/></svg>',
    );
    expect(driveIconToSet(earlier)).toBe(APP_ICON_URL);
    expect(driveIconToSet(APP_ICON_URL)).toBeNull();
  });

  it("leaves an icon that someone chose", () => {
    for (const chosen of [
      "https://example.org/team-logo.png",
      "data:image/png;base64,iVBORw0KGgo=",
      svgUrl('<svg xmlns="http://www.w3.org/2000/svg" id="our-team"/>'),
    ]) {
      expect(driveIconToSet(chosen)).toBeNull();
    }
  });
});
