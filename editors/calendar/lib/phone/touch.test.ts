import { expect, it } from "vitest";
import { landingStage } from "./sheet.js";
import {
  hourMin,
  landing,
  leansSide,
  pinched,
  speedometer,
  wayOf,
} from "./touch.js";

it("knows a swipe from a scroll, and neither from a tremble", () => {
  expect(wayOf(4, -7)).toBeNull();
  expect(wayOf(30, 8)).toBe("side");
  expect(wayOf(-30, 8)).toBe("side");
  expect(wayOf(12, 30)).toBe("up");
  expect(wayOf(20, 19)).toBe("up");
  // Let pass, the browser's own scroll would eat the tap after the swipe.
  expect(wayOf(9, -2)).toBe("side");
  expect(leansSide(9, -8)).toBe(true);
  expect(leansSide(8, -9)).toBe(false);
  expect(leansSide(31, -40)).toBe(false);
});

it("turns the page after a flick or a long pull, and else goes back", () => {
  expect(landing(-40, -0.8, 360)).toBe(1);
  expect(landing(40, 0.8, 360)).toBe(-1);
  expect(landing(-160, 0, 360)).toBe(1);
  expect(landing(160, 0, 360)).toBe(-1);
  expect(landing(-60, 0, 360)).toBe(0);
  // It was turned round at the end.
  expect(landing(-200, 0.8, 360)).toBe(0);
});

it("zooms around the hour between the fingers, within limits", () => {
  const start = { hour: 50, distance: 100, focus: 10 };
  expect(pinched(start, { distance: 200, y: 300 }, 28)).toEqual({
    hour: 100,
    scrollTop: 700,
  });
  expect(pinched(start, { distance: 900, y: 300 }, 28).hour).toBe(160);
  expect(pinched(start, { distance: 10, y: 300 }, 28)).toEqual({
    hour: 28,
    scrollTop: 0,
  });
  // The whole day fits when it is as low as it gets.
  expect(hourMin(720)).toBe(30);
});

it("measures the last moments, and nothing after a rest", () => {
  const pace = speedometer();
  pace.add(0, 0);
  pace.add(10, 200);
  pace.add(60, 250);
  expect(pace.speed(255)).toBeCloseTo(1);
  expect(pace.speed(400)).toBe(0);
  pace.reset();
  expect(pace.speed(255)).toBe(0);
});

it("lets a sheet rest at the nearest place, and flicks it to the next", () => {
  const at = (y: number, speed = 0) => landingStage(y, speed, 800, 200, 56);
  expect(at(20)).toBe("full");
  expect(at(560)).toBe("card");
  expect(at(730)).toBe("strip");
  expect(at(790)).toBe("gone");
  expect(at(560, -1)).toBe("full");
  expect(at(100, 1)).toBe("card");
  expect(at(610, 1)).toBe("strip");
  expect(at(750, 1)).toBe("gone");
});
