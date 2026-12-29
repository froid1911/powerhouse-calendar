/**
 * The second build: the guests' page, `editors/guest`, into
 * `dist/browser/guest`, beside what `ph-cli build` made. It runs after that
 * one and leaves its files alone.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const BROWSER = here("./dist/browser");

/** What may never be on a page that strangers open. */
const MEMBERS_ONLY = [
  "/node_modules/@powerhousedao/",
  "/node_modules/@renown/",
  "/node_modules/document-model/",
  "/editors/calendar/lib/api.ts",
  "/editors/calendar/lib/identity.ts",
  "/editors/calendar/lib/renown.ts",
  "/editors/calendar/lib/use-calendar.ts",
  "/document-models/",
  "/subgraphs/",
];

const membersOnly = {
  name: "calendar:members-only",
  generateBundle(_options, bundle) {
    for (const chunk of Object.values(bundle)) {
      if (chunk.type !== "chunk") continue;
      const found = chunk.moduleIds.filter((id) =>
        MEMBERS_ONLY.some((part) => id.includes(part)),
      );
      if (found.length > 0)
        this.error(`The guests' page must not hold ${found.join(", ")}`);
    }
  },
};

/**
 * Noise suppression is 210 KB that can't be made smaller, and imports nothing.
 * The app's build has it already, so the page loads it from there.
 */
const sharedNoise = {
  name: "calendar:shared-noise",
  enforce: "pre",
  resolveId(source) {
    if (!source.endsWith("/rnnoise-wasm.js") || !existsSync(BROWSER)) return;
    const files = readdirSync(BROWSER).filter((file) =>
      /^rnnoise-wasm-[\w-]+\.js$/.test(file),
    );
    if (files.length !== 1)
      this.error(
        `dist/browser has ${files.length} files with the noise suppression`,
      );
    return { id: `../${files[0]}`, external: true };
  },
};

/** The picture that chats show of a link, under the name that the page gives. */
const previewPicture = {
  name: "calendar:preview-picture",
  generateBundle() {
    this.emitFile({
      type: "asset",
      fileName: "guest/preview.png",
      source: readFileSync(here("./editors/guest/preview.png")),
    });
  },
};

/** The page needs the package's name and version, not the list of its parts. */
const ownName = {
  name: "calendar:own-name",
  enforce: "pre",
  load(id) {
    if (id !== here("./package.json")) return;
    const { name, version } = JSON.parse(readFileSync(id, "utf8"));
    return {
      code: `export default ${JSON.stringify({ name, version })}`,
      moduleType: "js",
    };
  },
};

export default defineConfig({
  root: here("./editors/guest"),
  // Every address is found from the file that names it.
  base: "./",
  publicDir: false,
  logLevel: "warn",
  resolve: { tsconfigPaths: false },
  plugins: [ownName, sharedNoise, membersOnly, previewPicture, tailwindcss()],
  build: {
    outDir: BROWSER,
    emptyOutDir: false,
    target: "es2022",
    // Data addresses would need a wider policy, and `eval` isn't in it.
    assetsInlineLimit: 0,
    modulePreload: false,
    chunkSizeWarningLimit: 1000,
    rolldownOptions: {
      input: here("./editors/guest/main.tsx"),
      output: {
        entryFileNames: "guest/index.js",
        chunkFileNames: "guest/[name]-[hash].js",
        // The big ones get the names that the app's build gave them.
        assetFileNames: ({ names }) =>
          names.some((name) => name.endsWith(".css"))
            ? "guest/index.css"
            : "assets/[name]-[hash][extname]",
      },
    },
  },
});
