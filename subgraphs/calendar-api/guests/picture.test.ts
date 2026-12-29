import { afterEach, beforeEach, expect, it, vi } from "vitest";
import pkg from "../../../package.json" with { type: "json" };
import { openPicture } from "./picture.js";

const PNG = Buffer.concat([
  Buffer.from("89504e470d0a1a0a", "hex"),
  Buffer.from("the rest"),
]);
const registry = vi.fn<(address: string) => Promise<Response>>();
beforeEach(() => {
  vi.stubEnv("PH_REGISTRY_URL", "https://registry.test");
  vi.stubGlobal("fetch", registry);
  registry.mockReset();
  registry.mockImplementation(() => Promise.resolve(new Response(PNG)));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const route = () => {
  const get = vi.fn();
  openPicture({ get });
  const [path, options, answer] = get.mock.calls[0] as [
    string,
    object,
    () => Promise<Response>,
  ];
  return { path, options, answer };
};

it("gives the registry's picture as a picture, and asks for it once", async () => {
  const { path, options, answer } = route();
  expect({ path, options }).toEqual({
    path: "call/preview.png",
    options: { auth: "public", body: "none" },
  });
  const all = await Promise.all([answer(), answer()]);
  all.push(await answer());
  for (const response of all) {
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await response.arrayBuffer())).toEqual(PNG);
  }
  expect(registry.mock.calls.map(([address]) => address)).toEqual([
    `https://registry.test/-/cdn/${pkg.name}@${pkg.version}/browser/guest/preview.png`,
  ]);
});

it("gives nothing else, and asks again later", async () => {
  const { answer } = route();
  registry.mockResolvedValueOnce(new Response("<html>"));
  expect((await answer()).status).toBe(404);
  registry.mockRejectedValueOnce(new Error("down"));
  expect((await answer()).status).toBe(404);
  registry.mockResolvedValueOnce(new Response(PNG, { status: 500 }));
  expect((await answer()).status).toBe(404);
  expect((await answer()).status).toBe(200);
});
