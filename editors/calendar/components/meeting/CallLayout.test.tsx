/** The choice of a layout, in the call and in its settings. */
import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Nothing is laid out here: the stores are read as they are.
vi.mock("react", async (real) => ({
  ...(await real<object>()),
  useSyncExternalStore: (_watch: unknown, now: () => unknown) => now(),
}));

const { LayoutChoice } = await import("./CallLayout.js");
const { InCall } = await import("./Meeting.js");
const { voiceOptions } = await import("../../lib/call/voice-options.js");

beforeEach(() => voiceOptions.set({ layout: "auto", tiles: 16 }));

type Element = ReactElement<Record<string, unknown> & { children?: ReactNode }>;
const elementsIn = (node: unknown): Element[] => {
  if (Array.isArray(node)) return node.flatMap(elementsIn);
  if (typeof node !== "object" || node === null || !("props" in node))
    return [];
  const element = node as Element;
  return [element, ...elementsIn(element.props.children)];
};
/** What is drawn, and the parts one can press. */
const choice = (onChoose?: () => void) => {
  let tree: ReactNode;
  const Probe = () => (tree = LayoutChoice({ onChoose }));
  const html = renderToStaticMarkup(<Probe />);
  const parts = elementsIn(tree);
  const radios = parts.filter(({ props }) => props.role === "radio");
  const slider = parts.find(({ props }) => props.type === "range")!;
  return { html, radios, slider };
};

describe("the choice", () => {
  it("names the four, says which one is on, and has one stop for Tab", () => {
    voiceOptions.set({ layout: "sidebar" });
    const radios = choice().html.match(/<button[^>]*role="radio"[^>]*>/g) ?? [];
    expect(radios.map((r) => /aria-label="([^"]*)"/.exec(r)?.[1])).toEqual([
      "Auto",
      "Tiled",
      "Spotlight",
      "Sidebar",
    ]);
    const chosen = radios.filter((r) => r.includes(`aria-checked="true"`));
    expect(chosen).toEqual(radios.filter((r) => r.includes(`tabindex="0"`)));
    expect(chosen).toEqual([radios[3]]);
  });

  it("keeps what is pressed and says so, also when it is on already", () => {
    const onChoose = vi.fn();
    const press = (at: number) =>
      (choice(onChoose).radios[at].props.onClick as () => void)();
    press(2);
    expect(voiceOptions.get().layout).toBe("spotlight");
    press(2);
    expect(onChoose).toHaveBeenCalledTimes(2);
  });

  it("goes on with the arrow keys, and takes the focus along", () => {
    const focus = vi.fn();
    const querySelector = vi.fn(() => ({ focus }));
    const press = (key: string) => {
      const preventDefault = vi.fn();
      const currentTarget = { parentElement: { querySelector } };
      const onKeyDown = choice().radios[0].props.onKeyDown as (
        event: object,
      ) => void;
      onKeyDown({ key, preventDefault, currentTarget });
      return preventDefault.mock.calls.length > 0;
    };
    expect(press("Tab")).toBe(false);
    expect(voiceOptions.get().layout).toBe("auto");
    expect(press("ArrowLeft")).toBe(true);
    expect(voiceOptions.get().layout).toBe("sidebar");
    expect(querySelector).toHaveBeenCalledWith(`[data-layout="sidebar"]`);
    expect(focus).toHaveBeenCalledOnce();
  });

  it("lets one set the tiles only where they count", () => {
    const { html, slider } = choice();
    expect(html).toContain("Tiles at most · 16");
    expect(slider.props.disabled).toBe(false);
    (slider.props.onChange as (event: object) => void)({
      target: { valueAsNumber: 0 },
    });
    expect(voiceOptions.get().tiles).toBe(4);
    voiceOptions.set({ layout: "spotlight" });
    expect(choice().slider.props.disabled).toBe(true);
  });
});

it("a guest has the button in the call, as members do", () => {
  const html = renderToStaticMarkup(
    <InCall
      room={{
        ...{ id: "guest", title: "Standup", hostId: null, locked: false },
        ...{ allowGuests: true, raisedHands: [], chat: [], guests: [] },
      }}
      myId="g_Bo"
      isHost={false}
      does={{
        sendChat: async () => null,
        setHand: async () => null,
        longest: 500,
      }}
      onLeave={() => undefined}
    />,
  );
  expect(html).toMatch(
    /<button[^>]*aria-label="Layout"[^>]*aria-expanded="false"/,
  );
});
