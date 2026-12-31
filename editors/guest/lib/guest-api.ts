/**
 * The guests' addresses on the Switchboard, `subgraphs/calendar-api/guests`.
 * Everything that a guest's page asks for goes through here.
 */

import type { Recurrence } from "../../../lib/recurrence.js";
import type { Response as Answer } from "../../calendar/lib/api.js";

export type { Answer };

/** A meeting as whoever holds its link may see it. */
export type Card = {
  title: string;
  startsAt: string | null;
  endsAt: string | null;
  /** Then the two are days, given as midnight UTC, and no moments. */
  allDay: boolean;
  /** Only for a repeating meeting. The timezone moves it with summer time. */
  repeats?: { every: Recurrence; until: string | null; timezone: string };
};

/** What this browser has said to the invitation. */
export type Mine = {
  name: string;
  answer: Answer;
  /** The meeting had another time then. */
  isOld: boolean;
};

/** Nobody new comes in, for now or for good. */
export type Closed = "EARLY" | "OVER" | "LOCKED";
/** This visit is at its end. */
export type Shut = "REFUSED" | "REMOVED" | "GONE";

export type GuestRoom = Card & {
  locked: boolean;
  hand: boolean;
  /** The call ids of those whose hand is up, also the reader's own. */
  raisedHands: string[];
  you: { callId: string; name: string };
  people: Array<{ callId: string; name: string; isGuest: boolean }>;
  chat: Array<{
    id: string;
    callId: string;
    name: string;
    text: string;
    at: string;
    isGuest: boolean;
  }>;
};

type ClosedCard = { state: Closed; mine?: Mine } & Card;
type Refusal<Code extends string> = {
  error: Code;
  /** Seconds, or null when waiting doesn't help. */
  retryAfter: number | null;
};

export type Looked =
  | ({ state: "OPEN"; mine?: Mine } & Card)
  | ClosedCard
  | { state: "GONE" };
export type Answered =
  | ({ state: Closed | "OPEN"; key: string; mine: Mine } & Card)
  | ClosedCard
  | { state: "GONE" }
  | Refusal<"NAME" | "SLOW_DOWN" | "TOO_MANY">;
export type Knocked =
  | { state: "WAITING" | "IN"; key: string }
  | ClosedCard
  | { state: Shut }
  | Refusal<"NAME" | "SLOW_DOWN" | "FULL">;
export type Visited =
  | { state: "WAITING"; teamIsHere: boolean }
  | { state: "IN"; room: GuestRoom }
  | ClosedCard
  | { state: Shut | "LEFT" };
export type PassGiven =
  | { url: string; token: string }
  | Refusal<"NOBODY_HERE" | "SLOW_DOWN">
  | ClosedCard
  | { state: Shut | "LEFT" }
  | { state: "WAITING" };

/** What comes back for a message or a hand. */
export type Changed =
  | Visited
  | Refusal<"TOO_FAST" | "NOT_IN_CALL" | "EMPTY" | "TOO_LONG" | "RAISED">;

/** No answer, or none that says anything: the same question can be put again. */
export class NoAnswer extends Error {
  constructor() {
    super(
      "We couldn't reach the meeting. Check your connection and try again.",
    );
  }
}

const PATIENCE_MS = 10_000;

export class GuestApi {
  /** `base` is the page's own address: the others are below it. */
  constructor(private readonly base: string) {}

  /** `key` is that of the answer from this browser, if it has given one. */
  look(link: string, key: string | null): Promise<Looked> {
    return this.ask("look", { link, ...(key ? { key } : {}) });
  }

  /** Without a key it is a new answer, and with one it changes that answer. */
  answer(
    link: string,
    name: string,
    answer: Answer,
    key: string | null,
  ): Promise<Answered> {
    const said = { link, name, answer };
    return this.ask("answer", { ...said, ...(key ? { key } : {}) });
  }

  /** `answerKey` tells the team that this browser was invited. */
  knock(
    link: string,
    name: string,
    key: string | null,
    answerKey: string | null,
  ): Promise<Knocked> {
    return this.ask("knock", {
      ...{ link, name },
      ...(key ? { key } : {}),
      ...(answerKey ? { answerKey } : {}),
    });
  }

  /** A page that asked too often heard nothing new, and asks again later. */
  async state(key: string): Promise<Visited> {
    const answer = await this.ask<Visited | Refusal<"TOO_FAST">>("state", {
      key,
    });
    if ("error" in answer) throw new NoAnswer();
    return answer;
  }

  pass(key: string): Promise<PassGiven> {
    return this.ask("pass", { key });
  }

  chat(key: string, text: string): Promise<Changed> {
    return this.ask("chat", { key, text });
  }

  hand(key: string, raised: boolean): Promise<Changed> {
    return this.ask("hand", { key, raised });
  }

  /** Goes. Whoever didn't hear it sees that nobody asks any more. */
  async leave(key: string): Promise<void> {
    await this.post("leave", { key }).catch(() => undefined);
  }

  /** The page goes away. If it only loads again, it asks for its state soon. */
  closing(key: string): void {
    const said = JSON.stringify({ key, closing: true });
    if (!navigator.sendBeacon?.(`${this.base}/leave`, said))
      void this.post("leave", { key, closing: true }, true).catch(
        () => undefined,
      );
  }

  private async ask<Answer>(what: string, input: object): Promise<Answer> {
    const response = await this.post(what, input).catch(() => null);
    const answer: unknown = await response?.json().catch(() => null);
    const { state, error, token } = (answer ?? {}) as Record<string, unknown>;
    if (
      !response ||
      response.status >= 500 ||
      ![state, error, token].some((one) => typeof one === "string")
    )
      throw new NoAnswer();
    const wait = Number(response.headers.get("retry-after"));
    return {
      ...(answer as object),
      ...(typeof error === "string" ? { retryAfter: wait || null } : {}),
    } as Answer;
  }

  private post(what: string, input: object, keepalive = false) {
    return fetch(`${this.base}/${what}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
      cache: "no-store",
      credentials: "omit",
      keepalive,
      signal: AbortSignal.timeout(PATIENCE_MS),
    });
  }
}
