/**
 * The door: what somebody without an account can ask, with a link that anybody
 * may have passed on. Nothing here writes to a document. What a guest gets is
 * listed field by field, so that a new field in a document stays inside.
 */
import { linkState, type LinkChecks, type LinkState } from "./link-state.js";
import { openLink } from "./secrets.js";
import { linkById } from "./store.js";
import type { Db } from "./tables.js";

export type GuestsDeps = {
  db: () => Promise<Db>;
  checks: LinkChecks;
  /** The guests' page on this Switchboard, such as `/api/…/call`. */
  path: () => string;
};

export type Reply = {
  status: number;
  body?: Record<string, unknown>;
  retryAfter?: number;
};

export const GONE: Reply = { status: 200, body: { state: "GONE" } };

const refuse = (
  status: number,
  error: string,
  message: string,
  more: { state?: string; retryAfter?: number } = {},
): Reply => ({
  status,
  body: { ...(more.state ? { state: more.state } : {}), error, message },
  ...(more.retryAfter ? { retryAfter: more.retryAfter } : {}),
});

export const tryAgain = () =>
  refuse(
    503,
    "TRY_AGAIN",
    "That didn't work just now. Try again in a moment.",
    {
      retryAfter: 3,
    },
  );

/** The meeting's card, for whoever holds its link. */
function told(link: LinkState): Record<string, unknown> {
  if (link.state === "GONE") return { state: "GONE" };
  const { title, startsAt, endsAt, allDay } = link.card;
  return { state: link.state, title, startsAt, endsAt, allDay };
}

export class Door {
  private readonly looks = new Map<string, Promise<LinkState>>();

  constructor(private readonly deps: GuestsDeps) {}

  async look(input: { link?: unknown }): Promise<Reply> {
    const id = openLink(input.link);
    if (!id) return GONE;
    // Many who ask at the same moment share one answer.
    const asked =
      this.looks.get(id) ??
      this.deps
        .db()
        .then((db) => linkById(db, id))
        .then((link) => linkState(link, this.deps.checks))
        .finally(() => this.looks.delete(id));
    this.looks.set(id, asked);
    return { status: 200, body: told(await asked) };
  }
}
