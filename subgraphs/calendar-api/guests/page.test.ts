/** The guests' page itself: what it loads, and what it may do. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import pkg from "../../../package.json" with { type: "json" };
import { guestPage, openPage, versionAt } from "./page.js";

const NAME = "@froid1911/powerhouse-calendar";
const installed = (version: string) =>
  `file:///srv/.ph/registry-packages/${NAME}@${version}/node/subgraphs/x.mjs`;

beforeEach(() => {
  vi.stubEnv("PH_REGISTRY_URL", "https://registry.test/");
  vi.stubEnv("LIVEKIT_URL", "wss://meet.test");
  vi.stubEnv("LIVEKIT_API_KEY", "key");
  vi.stubEnv("LIVEKIT_API_SECRET", "secret");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const open = async (at?: string) => {
  const page = guestPage("https://sb.test/api/x/call", at);
  const policy = new Map(
    (page.headers.get("content-security-policy") ?? "")
      .split("; ")
      .map((rule) => {
        const [name, ...sources] = rule.split(" ");
        return [name, sources] as const;
      }),
  );
  return { page, policy, html: await page.text() };
};

it("loads the build of the version that was installed", async () => {
  const at = installed("1.0.10-door");
  expect(versionAt(at)).toBe("1.0.10-door");
  const files = `https://registry.test/-/cdn/${NAME}@1.0.10-door/browser/`;
  const { html, policy } = await open(at);
  expect(html).toContain(`<script type="module" src="${files}guest/index.js"`);
  expect(html).toContain(
    `<link rel="stylesheet" href="${files}guest/index.css"`,
  );
  expect(policy.get("script-src")).toEqual([files, "'wasm-unsafe-eval'"]);
});

it("loads the package's own version when no registry installed it", async () => {
  for (const at of [undefined, "file:///home/me/calendar/dist/node/x.mjs"])
    expect((await open(at)).html).toContain(
      `${NAME}@${pkg.version}/browser/guest/index.js`,
    );
  // Another package's version, and one that isn't a version.
  expect(versionAt("file:///srv/@froid1911/other@9.9.9/x.mjs")).toBe(
    pkg.version,
  );
  expect(versionAt(installed('1.0.0"><script>'))).toBe(pkg.version);
});

it("takes the public registry when the server names none, or nonsense", async () => {
  for (const set of ["", "javascript:alert(1)", "https://x.test/a;b"]) {
    vi.stubEnv("PH_REGISTRY_URL", set);
    expect((await open()).html).toContain(
      `src="https://registry.vetra.io/-/cdn/${NAME}@`,
    );
  }
});

it("may reach the server, the registry's package and the call, and no more", async () => {
  const { page, policy } = await open();
  const files = `https://registry.test/-/cdn/${NAME}@${pkg.version}/browser/`;
  expect(policy.get("connect-src")).toEqual([
    "'self'",
    files,
    "wss://meet.test",
    "https://meet.test",
  ]);
  for (const name of ["default-src", "frame-ancestors", "base-uri"])
    expect(policy.get(name)).toEqual(["'none'"]);
  expect([...policy.values()].flat()).not.toContain("'unsafe-inline'");
  expect([...policy.values()].flat()).not.toContain("'unsafe-eval'");
  expect(page.headers.get("referrer-policy")).toBe("no-referrer");
  expect(page.headers.get("permissions-policy")).toContain(
    "camera=(self), microphone=(self), display-capture=(self)",
  );
});

it("reaches a call server without TLS, and the regions of LiveKit Cloud", async () => {
  vi.stubEnv("LIVEKIT_URL", "ws://localhost:7880");
  expect((await open()).policy.get("connect-src")?.slice(2)).toEqual([
    "ws://localhost:7880",
    "http://localhost:7880",
  ]);
  vi.stubEnv("LIVEKIT_URL", "wss://team.livekit.cloud");
  expect((await open()).policy.get("connect-src")).toContain(
    "https://*.livekit.cloud",
  );
});

/** The page as the server gives it for an address. */
const route = (previewed: Parameters<typeof openPage>[1]) => {
  type Page = (request: Request) => Promise<Response>;
  const opened: Array<{ path: string; options: object; page: Page }> = [];
  openPage(
    {
      get: (path: string, options: object, page: Page) => {
        opened.push({ path, options, page });
      },
    } as never,
    previewed,
  );
  const [{ path, options, page }] = opened;
  const at = async (search: string) =>
    (await page(new Request(`https://sb.test/api/x/call${search}`))).text();
  return { path, options, at };
};
const says = (html: string, name: string) =>
  new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)">`).exec(
    html,
  )?.[1];

it("is open to all, and says nothing of a meeting it isn't asked about", async () => {
  const { path, options, at } = route((id) =>
    Promise.resolve(id ? { title: "Secret", isPlanned: true } : null),
  );
  expect({ path, options }).toEqual({
    path: "call",
    options: { auth: "public", body: "none" },
  });
  const html = await at("");
  expect(html).toBe(await at("?n=1"));
  expect(html).not.toContain("Secret");
  expect(says(html, "og:title")).toBe("Join the call");
  // From here: the registry doesn't say that it is a picture.
  expect(says(html, "og:image")).toBe(
    `https://sb.test/api/x/call/preview.png?v=${pkg.version}`,
  );
});

it("gives the picture's address as it is reached from outside", async () => {
  const picture = async (address: string) => {
    const get = vi.fn();
    openPage({ get }, () => Promise.resolve(null));
    const [, , answer] = get.mock.calls[0] as [
      string,
      object,
      (request: Request) => Promise<Response>,
    ];
    const page = await answer(new Request(address));
    return says(await page.text(), "og:image")?.split("?")[0];
  };
  expect(await picture("http://sb.test/api/x/call/")).toBe(
    "https://sb.test/api/x/call/preview.png",
  );
  expect(await picture("http://localhost:4001/api/x/call")).toBe(
    "http://localhost:4001/api/x/call/preview.png",
  );
});

it("names the meeting for a preview, and nothing in the name can do harm", async () => {
  const { at } = route((id) =>
    Promise.resolve({ title: `"><script>${id}</script>'&`, isPlanned: true }),
  );
  const html = await at("?m=AAAA");
  expect(html).not.toContain("<script>AAAA");
  expect(says(html, "og:title")).toBe(
    "&#34;&#62;&#60;script&#62;AAAA&#60;/script&#62;&#39;&#38;",
  );
  expect(says(html, "og:description")).toContain(
    "You're invited".replace("'", "&#39;"),
  );
});

it("comes also when its meeting can't be found out", async () => {
  const { at } = route(() => Promise.reject(new Error("no database")));
  expect(says(await at("?m=AAAA"), "og:title")).toBe("Join the call");
});
