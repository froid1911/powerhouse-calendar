/**
 * The picture that chats show of a guest link. It is in this package's build
 * for browsers, which only the registry has, and the registry gives a picture
 * without saying that it is one: Discord and others leave it out then. So it
 * is fetched from there once and given from here, by its right name.
 */
import type { ScopedRouteHandle, Subgraph } from "@powerhousedao/reactor-api";
import { guestFiles } from "./page.js";
import { GUEST_PAGE } from "./routes.js";

const PNG = Buffer.from("89504e470d0a1a0a", "hex");
const MOST_BYTES = 1024 * 1024;
const WAIT_MS = 10_000;

async function fetchPicture(): Promise<Uint8Array<ArrayBuffer>> {
  const response = await fetch(`${guestFiles()}preview.png`, {
    signal: AbortSignal.timeout(WAIT_MS),
  });
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (
    !response.ok ||
    bytes.length > MOST_BYTES ||
    !PNG.equals(bytes.subarray(0, 8))
  )
    throw new Error("no picture");
  return bytes;
}

export function openPicture(
  http: Pick<Subgraph["http"], "get">,
): ScopedRouteHandle {
  // However many ask at once, the registry is asked once.
  let picture: ReturnType<typeof fetchPicture> | null = null;
  return http.get(
    `${GUEST_PAGE}/preview.png`,
    { auth: "public", body: "none" },
    async () => {
      picture ??= fetchPicture();
      const bytes = await picture.catch(() => null);
      const headers = { "x-content-type-options": "nosniff" };
      if (!bytes) {
        picture = null;
        return new Response(null, {
          status: 404,
          headers: { ...headers, "cache-control": "no-store" },
        });
      }
      return new Response(bytes, {
        headers: {
          ...headers,
          "content-type": "image/png",
          // Its address names the version.
          "cache-control": "public, max-age=604800",
        },
      });
    },
  );
}
