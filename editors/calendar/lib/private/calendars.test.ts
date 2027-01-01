import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CalendarEvent, CalendarSnapshot } from "../api.js";
import { eventHue, withPrivate } from "./calendars.js";
import { memoryStorage } from "./storage.fixture.js";

const event = (id: string) => ({ id }) as CalendarEvent;
const team = { name: "Team", events: [event("a")] } as CalendarSnapshot;
const mine = [event("b")];
const ids = (snapshot: CalendarSnapshot) => snapshot.events.map(({ id }) => id);

beforeEach(() => vi.stubGlobal("localStorage", memoryStorage()));
afterEach(() => vi.unstubAllGlobals());

it("puts both calendars together, without one that is switched off", () => {
  const shown = (shared: boolean, isPrivate: boolean) =>
    ids(withPrivate(team, mine, { shared, private: isPrivate }));
  expect(shown(true, true)).toEqual(["a", "b"]);
  expect(shown(true, false)).toEqual(["a"]);
  expect(shown(false, true)).toEqual(["b"]);
  expect(shown(false, false)).toEqual([]);
});

it("changes nothing for whoever has no private events", () => {
  expect(withPrivate(team, [])).toBe(team);
  expect(withPrivate(team, mine, { shared: true, private: false })).toBe(team);
});

it("gives private events their own colour, unless they have one", () => {
  expect(eventHue({ color: null })).toBe("");
  expect(eventHue({ color: null, isPrivate: true })).toBe("private");
  expect(eventHue({ color: "leaf", isPrivate: true })).toBe("leaf");
});

it("remembers in this browser what is switched off", async () => {
  const { renderToString } = await import("react-dom/server");
  const { createElement } = await import("react");
  const shownNow = async () => {
    vi.resetModules();
    const { showCalendar, useShownCalendars } = await import("./calendars.js");
    const Shown = () => JSON.stringify(useShownCalendars());
    const text = renderToString(createElement(Shown)).replaceAll("&quot;", '"');
    return { showCalendar, shown: JSON.parse(text) as unknown };
  };
  const first = await shownNow();
  expect(first.shown).toEqual({ shared: true, private: true });
  first.showCalendar("private", false);
  const second = await shownNow();
  expect(second.shown).toEqual({ shared: true, private: false });
  second.showCalendar("private", true);
  expect((await shownNow()).shown).toEqual({ shared: true, private: true });
});
