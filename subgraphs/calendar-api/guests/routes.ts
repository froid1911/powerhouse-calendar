/**
 * The guests' addresses, open to the whole internet. They are HTTP and not
 * GraphQL, as a Switchboard may ask everybody who uses GraphQL to sign in.
 */
import type { ScopedRouteHandle, Subgraph } from "@powerhousedao/reactor-api";
import { type Door, type Reply, tryAgain } from "./door.js";
import { addressOf } from "./pace.js";

export const GUEST_PAGE = "call";
const MOST_BYTES = 4096;
/** A dead link is looked up and an invented one isn't. Nobody can time that. */
const GONE_TAKES = 250;

type Input = Record<string, unknown>;

/** Whatever it is called: a page that closes can only send plain text. */
async function inputOf(request: Request): Promise<Input> {
  try {
    const input: unknown = JSON.parse(await request.text());
    return typeof input === "object" && input ? { ...input } : {};
  } catch {
    return {};
  }
}

function send({ status, body, retryAfter }: Reply): Response {
  const headers = new Headers({
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
    ...(retryAfter ? { "retry-after": String(retryAfter) } : {}),
  });
  if (!body) return new Response(null, { status, headers });
  headers.set("content-type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(body), { status, headers });
}

export function openDoor(
  http: Pick<Subgraph["http"], "post">,
  door: Door,
  goneTakes = GONE_TAKES,
): ScopedRouteHandle[] {
  const answers: Record<
    string,
    (input: Input, request: Request) => Promise<Reply>
  > = {
    look: (input) => door.look(input),
    answer: (input, request) => door.answer(input, addressOf(request.headers)),
    knock: (input, request) => door.knock(input, addressOf(request.headers)),
    state: (input) => door.state(input),
    pass: (input) => door.pass(input),
    leave: (input) => door.leave(input),
    chat: (input) => door.chat(input),
    hand: (input) => door.hand(input),
  };
  return Object.entries(answers).map(([name, answer]) =>
    http.post(
      `${GUEST_PAGE}/${name}`,
      { auth: "public", body: "parsed", maxBodyBytes: MOST_BYTES },
      async (request) => {
        const least = goneTakes
          ? new Promise((done) => setTimeout(done, goneTakes))
          : null;
        const reply = await inputOf(request)
          .then((input) => answer(input, request))
          .catch((error: unknown) => {
            // Its message only: what was asked for is a secret.
            const why = error instanceof Error ? error.message : "unknown";
            console.warn(`[calendar-api] call/${name} failed: ${why}`);
            return tryAgain();
          });
        if (reply.body?.state === "GONE") await least;
        return send(reply);
      },
    ),
  );
}
