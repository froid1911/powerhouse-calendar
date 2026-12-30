/** What is on the stage of a call, and where. */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  FIRST_PAIR_VIEW,
  type PairView,
  placesOf,
  planOf,
} from "../../lib/call/call-layout.js";
import { voiceOptions } from "../../lib/call/voice-options.js";
import type { Person } from "../../lib/livekit.js";
import { Pictures } from "./Stage.js";

// Without a page there is no store to follow.
vi.mock("../../lib/call/voice-options.js", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("../../lib/call/voice-options.js")>();
  return { ...original, useVoiceOptions: original.voiceOptions.get };
});
beforeEach(() => voiceOptions.set({ layout: "auto", tiles: 16 }));

const WIDE = { width: 1200, height: 700 };
const picture = {
  mediaStreamTrack: { getSettings: () => ({}) },
} as never as NonNullable<Person["camera"]>;
/** Number 1 is oneself. */
const person = (at: number, more: Partial<Person> = {}): Person => ({
  ...{ id: `p${at}`, name: `Person ${at}`, isLocal: at === 1, isGuest: false },
  ...{ micOn: true, speaking: false, weakConnection: false },
  ...{ camera: null, screen: null, ...more },
});
const people = (count: number, more?: Partial<Person>) =>
  Array.from({ length: count }, (_, at) => person(at + 1, more));

type Props = Parameters<typeof Pictures>[0];
const draw = (all: Person[], more: Partial<Props> = {}) => {
  const html = renderToStaticMarkup(
    <Pictures
      people={all}
      raisedHands={[]}
      pin={null}
      onPin={() => undefined}
      page={0}
      onPage={() => undefined}
      size={WIDE}
      speaker={null}
      pair={{
        view: FIRST_PAIR_VIEW,
        onView: () => undefined,
        shown: true,
        covered: () => ({ top: 0, bottom: 0 }),
        fullScreen: { can: true, isFull: false, toggle: () => undefined },
      }}
      {...more}
    />,
  );
  const tiles = (html.match(/<figure.*?<\/figure>/g) ?? []).map((tile) => {
    const [left, top, width, height] = [
      ...(/style="([^"]*)"/.exec(tile)?.[1] ?? "").matchAll(/[\d.]+/g),
    ].map(Number);
    const name = /<span class="truncate">([^<]*)</.exec(tile)?.[1];
    return { html: tile, name, left, top, width, height };
  });
  return { html, tiles, names: tiles.map(({ name }) => name) };
};

describe("the tiles", () => {
  it("are there for everybody, with a name where there is no video", () => {
    const all = [person(1), person(2, { camera: picture }), person(3)];
    for (const layout of ["auto", "tiled", "sidebar"] as const) {
      voiceOptions.set({ layout });
      const { tiles, names } = draw(all);
      expect(names).toEqual(["You", "Person 2", "Person 3"]);
      expect(tiles.map((tile) => tile.html.includes("<video"))).toEqual([
        false,
        true,
        false,
      ]);
      expect(tiles[2].html).toContain("data-hue");
    }
  });

  it("have one size and fill the stage in Auto and Tiled", () => {
    const { tiles } = draw(people(4));
    expect(new Set(tiles.map(({ width }) => width)).size).toBe(1);
    expect(tiles[0].width).toBeGreaterThan(550);
  });

  it("keep their order in every layout, so that no picture goes black", () => {
    const all = people(6).map((p) => ({ ...p, camera: picture }));
    const orders = (["auto", "tiled", "sidebar"] as const).map((layout) => {
      voiceOptions.set({ layout });
      return draw(all, { speaker: "p4" }).names;
    });
    expect(orders[1]).toEqual(orders[0]);
    expect(orders[2]).toEqual(orders[0]);
  });

  it("glide for 200 ms, and not with reduced motion", () => {
    const [{ html }] = draw(people(2)).tiles;
    expect(html).toContain("duration-200");
    expect(html).toContain("motion-reduce:transition-none!");
  });

  it("have the picture of a person above the name when they are small", () => {
    voiceOptions.set({ layout: "sidebar" });
    const all = [person(1), person(2), person(3, { isGuest: true })];
    const phone = draw(all, { size: { width: 336, height: 520 } });
    const small = phone.tiles.find(({ name }) => name === "Person 3")!;
    expect(small.height).toBeLessThan(90);
    const font = Number(/font-size:([\d.]+)px/.exec(small.html)?.[1]);
    // The row of the name is 26 high.
    expect(font * 2.8).toBeLessThanOrEqual(small.height - 26);
    expect(small.html).toContain("pb-6.5");
    // The mark leaves the name its room, and is still there.
    expect(small.html).toMatch(/Guest<\/span><figcaption/);
    expect(draw(all).tiles[1].html).not.toContain("pb-6.5");
  });
});

describe("a layout", () => {
  it("draws nobody but the large one in Spotlight, so nobody else is received", () => {
    voiceOptions.set({ layout: "spotlight" });
    const all = people(5, { camera: picture });
    const { html, tiles, names } = draw(all, { speaker: "p4" });
    expect(names).toEqual(["Person 4"]);
    expect(tiles[0]).toMatchObject({ left: 0, top: 0, ...WIDE });
    expect(html.match(/<video/g)).toHaveLength(1);
  });

  it("puts a shared screen in front, but for Tiled", () => {
    const all = [person(1), person(2, { screen: picture }), person(3)];
    const widths = () => draw(all).tiles.map(({ width }) => width);
    const [screen, ...others] = widths();
    expect(screen).toBeGreaterThan(Math.max(...others) * 3);
    voiceOptions.set({ layout: "tiled" });
    expect(new Set(widths()).size).toBe(1);
  });

  it("comes after a pin", () => {
    const all = [person(1), person(2, { screen: picture }), person(3)];
    for (const layout of ["auto", "tiled", "spotlight", "sidebar"] as const) {
      voiceOptions.set({ layout });
      const { tiles } = draw(all, { pin: "p3:camera" });
      const [largest] = tiles.toSorted((a, b) => b.width - a.width);
      expect(largest.name).toBe("Person 3");
      expect(largest.html).toContain("Unpin Person 3");
    }
  });

  it("leaves a way out of a pin when everybody else has left", () => {
    expect(draw(people(1), { pin: "p1:camera" }).html).toContain("Unpin You");
    expect(draw(people(1)).html).not.toContain("Pin You");
  });
});

describe("more people than tiles", () => {
  it("are on other pages", () => {
    const first = draw(people(20));
    expect(first.names).toHaveLength(16);
    expect(first.html).toContain("Page 1 of 2");
    expect(first.html).toMatch(/aria-label="Previous page"[^>]*disabled=/);
    expect(first.html).not.toMatch(/aria-label="Next page"[^>]*disabled=/);
    const last = draw(people(20), { page: 1 });
    expect(last.names).toEqual([17, 18, 19, 20].map((at) => `Person ${at}`));
    expect(last.html).toMatch(/aria-label="Next page"[^>]*disabled=/);
    expect(draw(people(16)).html).not.toContain("Page");
  });

  it("leave the row of the pages free", () => {
    for (const { top, height } of draw(people(20)).tiles)
      expect(top + height).toBeLessThanOrEqual(WIDE.height - 52);
  });

  it("are named above the pictures when they speak or raise a hand", () => {
    const all = people(20).map((p) => ({
      ...p,
      speaking: ["p1", "p2", "p18"].includes(p.id),
      isGuest: p.id === "p18",
    }));
    const raisedHands = ["p20", "p3", "p17", "p19"];
    const { html } = draw(all, { raisedHands });
    expect(html).toContain(">Speaking: Person 18 (guest)<");
    expect(html).toContain(">Hand raised: Person 20, Person 17 and 1 more<");
    const next = draw(all, { raisedHands, page: 1 }).html;
    expect(next).toContain(">Speaking: Person 2<");
    expect(next).toContain(">Hand raised: Person 3<");
  });

  it("never make the row of the pages come and go", () => {
    voiceOptions.set({ layout: "sidebar" });
    const all = people(8);
    // With the row, the strip moves to the side, where it needs no pages.
    const pagesAt = (height: number) => {
      const tiles = all.map(({ id, isLocal: mine }) => ({
        ...{ id, userId: id, screen: false, video: false, mine },
      }));
      const room = { width: 800, height };
      const choice = { layout: "sidebar", tiles: 16 } as const;
      return placesOf(planOf(tiles, choice, null, null, room), tiles, 0, room)
        .pages;
    };
    expect([pagesAt(820), pagesAt(820 - 52)]).toEqual([2, 1]);
    const { html, tiles } = draw(all, { size: { width: 800, height: 820 } });
    expect(tiles).toHaveLength(8);
    expect(html).not.toContain("Page");
  });
});

it("shows what is said above the pictures also before it has a size", () => {
  const { html, tiles } = draw(people(3, { speaking: true }), {
    size: { width: 0, height: 0 },
    children: "Reconnecting",
  });
  expect(tiles).toEqual([]);
  expect(html).toContain("Reconnecting");
  expect(html).not.toContain("Speaking");
});

describe("two people with their cameras on", () => {
  const both = people(2, { camera: picture });
  const draws = (all: Person[], more: Partial<Props> = {}) => {
    const { html, tiles } = draw(all, more);
    return {
      html,
      tiles,
      small: tiles.map((tile) => tile.html.includes("data-small-picture")),
      menu: html.includes('aria-label="How you see each other"'),
    };
  };
  const look = (view: Partial<PairView>, shown = true): Partial<Props> => ({
    pair: {
      view: { ...FIRST_PAIR_VIEW, ...view },
      onView: () => undefined,
      shown,
      covered: () => ({ top: 0, bottom: 0 }),
      fullScreen: { can: false, isFull: false, toggle: () => undefined },
    },
  });

  it("see the other one on all of the stage and themselves in a corner", () => {
    const { tiles, small, menu } = draws(both);
    expect(small).toEqual([true, false]);
    expect(tiles[1]).toMatchObject({ left: 0, top: 0, ...WIDE });
    expect(tiles[0].width).toBeLessThan(WIDE.width / 4);
    expect(tiles[0].html).toContain("Enlarge: your picture");
    expect(menu).toBe(true);
  });

  it("change places, or stand side by side", () => {
    expect(draws(both, look({ swapped: true })).small).toEqual([false, true]);
    const { tiles, small, html } = draws(both, look({ halves: true }));
    expect(small).toEqual([false, false]);
    expect(tiles.map(({ width }) => width)).toEqual([598, 598]);
    expect(html).toContain('aria-label="One large"');
  });

  it("say the name with the buttons, and always who is muted", () => {
    const isNamed = (all: Person[]) =>
      !/<figcaption class="[^"]*opacity-0/.test(
        draws(all, look({}, false)).tiles[1].html,
      );
    expect(isNamed(both)).toBe(false);
    expect(isNamed([both[0], { ...both[1], micOn: false }])).toBe(true);
  });

  it("have the usual tiles without a camera, with a screen, or with others", () => {
    for (const all of [
      people(2),
      [both[0], person(2)],
      [both[0], { ...both[1], screen: picture }],
      people(3, { camera: picture }),
    ])
      expect(draws(all).menu).toBe(false);
    voiceOptions.set({ layout: "tiled" });
    expect(draws(both).menu).toBe(false);
  });
});
