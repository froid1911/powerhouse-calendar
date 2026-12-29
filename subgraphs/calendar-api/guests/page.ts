/**
 * The guests' page: the same few lines for everybody. All they hold about a
 * meeting is its name, for the preview that a chat shows of the link, and only
 * where the address says which meeting it is. What runs in it is this package's own build for guests,
 * `editors/guest`, which the registry serves. A Switchboard that installed the
 * package from there has only its server files.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { ScopedRouteHandle, Subgraph } from "@powerhousedao/reactor-api";
import pkg from "../../../package.json" with { type: "json" };
import { liveKitConfig } from "../livekit.js";
import type { SharedMeeting } from "./door.js";
import { GUEST_PAGE } from "./routes.js";

const REGISTRY = "https://registry.vetra.io";

/** A registry's address without a slash at its end, or null. */
function cleanAddress(address: unknown): string | null {
  if (typeof address !== "string" || !URL.canParse(address)) return null;
  const { protocol, origin, pathname } = new URL(address);
  return /^https?:$/.test(protocol) && !/[;,]/.test(pathname)
    ? origin + pathname.replace(/\/+$/, "")
    : null;
}

function configured(): unknown {
  try {
    const file = readFileSync("powerhouse.config.json", "utf8");
    return (JSON.parse(file) as { packageRegistryUrl?: unknown })
      .packageRegistryUrl;
  } catch {
    return null;
  }
}

/**
 * Where this server gets its packages, as Switchboard itself finds it out.
 * Never from a request: whoever could name it would run their script here.
 */
const registry = () =>
  cleanAddress(process.env.PH_REGISTRY_URL?.trim()) ??
  cleanAddress(configured()) ??
  REGISTRY;

/**
 * The version that Switchboard installed, which stands in the path of this
 * file. A trial can install a build under another version than its own. The
 * built-in one is for a package that isn't from a registry.
 */
export function versionAt(url: string): string {
  const [, rest = ""] = decodeURIComponent(url).split(`/${pkg.name}@`);
  return /^(\d+\.\d+\.\d+[\w.+-]*)\//.exec(rest)?.[1] ?? pkg.version;
}

/** The call server, as a web page asks it: over a socket, and to look why not. */
function callServer(): string[] {
  const { url } = liveKitConfig();
  if (!url || !URL.canParse(url)) return [];
  const { protocol, host } = new URL(url);
  const s = /^(wss|https):$/.test(protocol) ? "s" : "";
  // LiveKit Cloud sends people on to the region that is next to them.
  const hosts = [host, ...(/\.livekit\.cloud$/.test(host) ? [CLOUD] : [])];
  return hosts.flatMap((one) => [`ws${s}://${one}`, `http${s}://${one}`]);
}
const CLOUD = "*.livekit.cloud";

/** Only until the build is there, or if it never comes. */
const STYLE = `
:root{color-scheme:light dark;font:16px/1.5 system-ui,sans-serif}
body{margin:0}
.first{display:grid;min-height:100vh;place-content:center;padding:1.5rem;text-align:center}
.first p{margin:.25rem}
.late{animation:late 0s 12s both}
@keyframes late{from{visibility:hidden}to{visibility:visible}}
`;
const STYLE_HASH = createHash("sha256").update(STYLE).digest("base64");

const ICON = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#1857c4"/><path d="M5 8h9v8H5zM14 11l5-2.500v7L14 13" fill="none" stroke="#fff" stroke-width="1.800" stroke-linejoin="round"/></svg>`,
)}`;

const WITHOUT_ACCOUNT = "You need no account.";

const safe = (text: string) =>
  text.replace(/[&<>"']/g, (sign) => `&#${sign.charCodeAt(0)};`);

/** The name, a few words and the picture that chats show of a link. */
function previewOf(picture: string, meeting: SharedMeeting | null): string {
  const title = meeting?.title || "Join the call";
  const words = meeting?.isPlanned
    ? "You're invited. Open the link to see when it is, to answer or to join."
    : "Type your name and ask to join.";
  return Object.entries({
    "og:type": "website",
    "og:site_name": "Calendar",
    "og:title": title,
    "og:description": `${words} ${WITHOUT_ACCOUNT}`,
    "og:image": picture,
    "og:image:width": "1200",
    "og:image:height": "630",
    "og:image:alt": "A calendar page and a camera",
    "twitter:card": "summary_large_image",
  })
    .map(
      ([name, says]) =>
        `<meta ${name.startsWith("og:") ? "property" : "name"}="${name}" content="${safe(says)}">`,
    )
    .join("\n");
}

const html = (
  base: string,
  picture: string,
  meeting: SharedMeeting | null,
) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, interactive-widget=resizes-content">
<meta name="color-scheme" content="light dark">
<title>Join the call</title>
<meta name="description" content="Type your name and ask to join. ${WITHOUT_ACCOUNT}">
${previewOf(picture, meeting)}
<link rel="icon" href="${ICON}">
<style>${STYLE}</style>
<link rel="stylesheet" href="${base}index.css" crossorigin>
<script type="module" src="${base}index.js" crossorigin></script>
</head>
<body>
<div id="root"><div class="first">
<p role="status">Opening the call…</p>
<p class="late">This takes long. Check your connection and reload the page.</p>
<noscript><p>This page needs JavaScript.</p></noscript>
</div></div>
</body>
</html>
`;

/** What the page may do. All that isn't named is refused. */
const policy = (files: string) =>
  [
    "default-src 'none'",
    // WebAssembly: noise suppression, and finding the person in a picture.
    `script-src ${files} 'wasm-unsafe-eval'`,
    // A clock that goes on in a hidden tab. The page makes it itself.
    "worker-src blob:",
    `style-src ${files} 'sha256-${STYLE_HASH}'`,
    ["connect-src 'self'", files, ...callServer()].join(" "),
    "img-src data:",
    "media-src blob:",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");

const MINE = [
  ...["camera", "microphone", "display-capture", "autoplay"],
  ...["speaker-selection", "screen-wake-lock"],
];
const NOBODYS = [
  ...["geolocation", "midi", "payment", "usb", "serial", "hid", "bluetooth"],
  ...["clipboard-read", "publickey-credentials-get", "web-share"],
  ...["publickey-credentials-create", "identity-credentials-get"],
  ...["local-network-access", "idle-detection", "browsing-topics"],
];
const PERMISSIONS = [
  ...MINE.map((name) => `${name}=(self)`),
  ...NOBODYS.map((name) => `${name}=()`),
].join(", ");

/** Only this package in this version, not all that the registry has. */
const filesOf = (at: string) =>
  `${registry()}/-/cdn/${pkg.name}@${versionAt(at)}/browser/`;

/** Where the guests' own build is. */
export const guestFiles = (at = import.meta.url) => `${filesOf(at)}guest/`;

/** `address`: the page's own, as whoever opens it wrote it. */
export function guestPage(
  address: string,
  at = import.meta.url,
  meeting: SharedMeeting | null = null,
): Response {
  const files = filesOf(at);
  const { origin, pathname } = new URL(address);
  const picture = `${origin}${pathname.replace(/\/+$/, "")}/preview.png?v=${encodeURIComponent(versionAt(at))}`;
  return new Response(html(guestFiles(at), picture, meeting), {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": policy(files),
      "permissions-policy": PERMISSIONS,
      "referrer-policy": "no-referrer",
      "cross-origin-opener-policy": "same-origin",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
      "x-robots-tag": "noindex",
      // It names a version, so an old one would show an old page.
      "cache-control": "no-store",
    },
  });
}

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/;

/** The page comes whatever happens: without its meeting it still works. */
export const openPage = (
  http: Pick<Subgraph["http"], "get">,
  previewed: (id: string | null) => Promise<SharedMeeting | null>,
): ScopedRouteHandle =>
  http.get(
    GUEST_PAGE,
    { auth: "public", body: "none" },
    async (request: Request) => {
      const address = new URL(request.url);
      // A server behind a proxy may take itself to be reached without
      // encryption. No browser gives a page like that the microphone, so
      // whoever has guests is reached with it.
      if (!LOCAL.test(address.hostname)) address.protocol = "https:";
      const meeting = await previewed(address.searchParams.get("m")).catch(
        () => null,
      );
      return guestPage(address.href, import.meta.url, meeting);
    },
  );
