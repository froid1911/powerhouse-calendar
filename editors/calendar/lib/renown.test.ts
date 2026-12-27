import { afterEach, describe, expect, it, vi } from "vitest";
import { nameAtRenown } from "./renown.js";

const BASE = "https://renown.test";
const ADDRESS = `0x${"a".repeat(40)}`;

/** Answers by path. A path that is missing isn't reachable. */
function renownWith(answers: Record<string, unknown>) {
  vi.stubGlobal("fetch", async (url: string) => {
    const path = new URL(url).pathname;
    if (!(path in answers)) throw new TypeError("Failed to fetch");
    return Response.json(answers[path]);
  });
}
const ask = () => nameAtRenown(BASE, ADDRESS, new AbortController().signal);
const switchboard = { endpoint: "https://profiles.test/graphql" };

afterEach(() => vi.unstubAllGlobals());

describe("nameAtRenown", () => {
  it("prefers the name somebody chose", async () => {
    renownWith({
      "/api/switchboard": switchboard,
      "/graphql": {
        data: {
          renownUsers: [{ displayName: " Bea B ", username: "bea.eth" }],
        },
      },
    });
    expect(await ask()).toBe("Bea B");
  });

  it("asks the profile call when the other way fails", async () => {
    renownWith({ "/api/profile": { profile: { username: "bea.eth" } } });
    expect(await ask()).toBe("bea.eth");
  });

  it("has no name for an address, for nobody, and without Renown", async () => {
    renownWith({ "/api/profile": { profile: { username: "0xaaaa…aaaa" } } });
    expect(await ask()).toBeNull();
    renownWith({
      "/api/switchboard": switchboard,
      "/graphql": { data: { renownUsers: [] } },
    });
    expect(await ask()).toBeNull();
    renownWith({});
    expect(await ask()).toBeNull();
  });
});
