/** What strangers download: the build itself, as `bun run build` makes it. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { build, type Rolldown } from "vite";
import { beforeAll, describe, expect, it } from "vitest";
import pkg from "../../package.json" with { type: "json" };

const ROOT = join(import.meta.dirname, "../..");
const CONFIG = join(ROOT, "vite.guest.config.mjs");
type Output = Rolldown.RolldownOutput["output"][number];
let output: Output[];

const make = async (more: object = {}) => {
  const made = await build({
    configFile: CONFIG,
    ...more,
    build: { write: false },
  });
  return (made as Rolldown.RolldownOutput).output;
};
const chunks = () => output.filter((file) => file.type === "chunk");
const main = () => chunks().find((file) => file.fileName === "guest/index.js")!;

beforeAll(async () => {
  output = await make();
}, 60_000);

describe("the guests' build", () => {
  it("has the three files that the page names", () => {
    const names = output.map((file) => file.fileName);
    expect(names).toContain("guest/index.js");
    expect(names).toContain("guest/index.css");
    expect(names).toContain("guest/preview.png");
    for (const name of names) expect(name).toMatch(/^(guest|assets)\//);
  });

  it("holds nothing of Connect or Renown, and no list of our parts", () => {
    for (const { fileName, moduleIds, code } of chunks()) {
      expect(moduleIds.join("\n"), fileName).not.toMatch(
        /@powerhousedao\/|@renown\/|document-model|use-calendar|lib\/api\.ts/,
      );
      expect(code, fileName).not.toMatch(
        /renown|reactor-browser|devDependencies/i,
      );
    }
  });

  it("knows its version", () => {
    expect(main().code).toContain(pkg.name);
    expect(main().code).toContain(pkg.version);
  });

  it("runs under a policy without eval, data addresses and inline scripts", () => {
    for (const { fileName, code } of chunks())
      expect(code, fileName).not.toMatch(
        /\beval\(|new Function\(|(?:import|from)\s*\(?["'`](?:data|blob|https?):/,
      );
  });

  it("has the choice of a layout, with the styles that hide and still it", () => {
    expect(main().code).toContain("Everyone the same size");
    const css = output.find((file) => file.fileName === "guest/index.css");
    const styles = css?.type === "asset" ? String(css.source) : "";
    expect(styles).toContain("motion-reduce\\:transition-none\\!");
    expect(styles).toContain("sm\\:max-md\\:hidden\\!");
  });

  it("loads the big parts only when they are used", () => {
    expect(main().imports).toEqual([]);
    expect(main().code.length).toBeLessThan(700_000);
    expect(main().dynamicImports.join()).toMatch(/livekit-client/);
    expect(main().dynamicImports.join()).toMatch(/rnnoise-wasm/);
    expect(main().code).not.toContain("AGFzbQ");
  });
});

it("nothing in the app leads to the guests' page", () => {
  const sources = (folder: string): string[] =>
    readdirSync(join(ROOT, folder), { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file))
      .map((file) => join(folder, file));
  const others = ["editors", "subgraphs", "processors", "lib"]
    .flatMap(sources)
    .filter((file) => !file.startsWith(join("editors", "guest")));
  expect(others.length).toBeGreaterThan(50);
  for (const file of others)
    expect(readFileSync(join(ROOT, file), "utf8"), file).not.toMatch(
      /(?:from|import\()\s*["'][^"']*\/guest\//,
    );
});
