/**
 * A guest's visit, from opening the link to the goodbye: what the server says,
 * and which of the page's views that is. It knows nothing of the page itself.
 */
import type { CallEnd } from "../../calendar/lib/livekit.js";
import type { After } from "./clock.js";
import {
  NoAnswer,
  type Answer,
  type Card,
  type Changed,
  type Closed,
  type GuestApi,
  type GuestRoom,
  type Looked,
  type Mine,
  type PassGiven,
  type Shut,
  type Visited,
} from "./guest-api.js";
import type { Keep } from "./keep.js";
import { UNDONE } from "./undone.js";

export type View =
  | { at: "loading" }
  /** It is too early to join. They can say if they are coming. */
  | { at: "invited"; card: Card }
  /** They can ask to join. */
  | { at: "door"; card: Card }
  /** They were let in before, and come back with a new page. */
  | { at: "welcome"; card: Card }
  | { at: "waiting"; card: Card; teamIsHere: boolean }
  | {
      at: "closed";
      why: Exclude<Closed, "EARLY">;
      card: Card;
      wasIn: boolean;
    }
  | { at: "call"; card: Card; room: GuestRoom | null }
  | { at: "left"; why: "YOU" | "TEAM" | "ELSEWHERE" | "LOST"; card: Card }
  | { at: "shut"; why: Shut };

export type VisitState = {
  /** Their answer to the invitation, as the server has it. */
  mine: Mine | null;
  view: View;
  /** They asked, and there is no answer yet. */
  asking: boolean;
  /** Why asking didn't work. */
  problem: "NAME" | "SLOW_DOWN" | "FULL" | "TOO_MANY" | "NO_ANSWER" | null;
  /** The last question got no answer. It is put again. */
  isOffline: boolean;
};

const WAITING_MS = 3000;
/** Longer than this between two questions, and they are off the list. */
const STAY_LISTED_MS = 10_000;
const LOOK_AGAIN_MS = 30_000;
const IN_CALL_MS = 60_000;

const NO_CARD: Card = {
  title: "",
  startsAt: null,
  endsAt: null,
  allDay: false,
};

export type VisitDeps = {
  api: Pick<
    GuestApi,
    | "look"
    | "answer"
    | "knock"
    | "state"
    | "pass"
    | "leave"
    | "closing"
    | "chat"
    | "hand"
  >;
  link: string;
  keep: Keep;
  after: After;
  isHidden: () => boolean;
};

/** Longer than a slow connection takes to bring the page again. */
const UNLOADS_WITHIN_MS = 15_000;

export class Visit {
  private state: VisitState = {
    view: { at: "loading" },
    mine: null,
    asking: false,
    problem: null,
    isOffline: false,
  };
  private key: string | null;
  /** Of their answer, which they can only change with it. */
  private answerKey: string | null;
  private card: Card = NO_CARD;
  /** What they do makes an answer worthless that was asked for before it. */
  private turn = 0;
  private isAsking = false;
  /** Something changed while a question was on its way. */
  private isStale = false;
  /** The page is being left. LiveKit hangs up then, which is no lost call. */
  private isUnloading = false;
  private endMeanwhile: CallEnd | null = null;
  private cancel: () => void = () => undefined;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly deps: VisitDeps) {
    this.key = deps.keep.key();
    this.answerKey = deps.keep.answerKey();
  }

  readonly get = () => this.state;
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Asks now what is due, such as when the reader comes back to the page. */
  readonly refresh = async (): Promise<void> => {
    if (this.isAsking || this.dueIn() === null) return;
    this.cancel();
    this.isAsking = true;
    const { turn } = this;
    try {
      await this.askServer(turn);
      this.set({ isOffline: false });
    } catch (error) {
      if (!(error instanceof NoAnswer)) console.error("[calendar]", error);
      if (turn === this.turn) this.set({ isOffline: true });
    }
    this.isAsking = false;
    if (this.isStale) {
      this.isStale = false;
      return this.refresh();
    }
    this.plan();
  };

  /** The server says that something changed in the call. */
  readonly news = (): void => {
    if (this.state.view.at !== "call") return;
    if (this.isAsking) this.isStale = true;
    else void this.refresh();
  };

  /** Both say why it didn't work, or give null. */
  readonly say = (text: string): Promise<string | null> =>
    this.change("chat", (key) => this.deps.api.chat(key, text));
  readonly raiseHand = (raised: boolean): Promise<string | null> =>
    this.change("hand", (key) => this.deps.api.hand(key, raised));

  private async change(
    what: "chat" | "hand",
    ask: (key: string) => Promise<Changed>,
  ): Promise<string | null> {
    if (!this.key) return UNDONE[what].NO_ANSWER;
    // An answer to an earlier question doesn't know of this yet.
    this.turn += 1;
    const { turn } = this;
    const answer = await ask(this.key).catch(() => null);
    if (!answer) return UNDONE[what].NO_ANSWER;
    if ("error" in answer)
      return UNDONE[what][answer.error] ?? UNDONE[what].NO_ANSWER;
    if (turn !== this.turn) {
      this.news();
      return null;
    }
    if (this.isAsking) {
      // Its answer can be older than this one, or newer: ask once more.
      this.turn += 1;
      this.isStale = true;
    }
    this.take(answer, true);
    return null;
  }

  async ask(name: string): Promise<void> {
    if (this.state.asking) return;
    this.turn += 1;
    const { turn } = this;
    this.set({ asking: true, problem: null });
    this.deps.keep.setName(name);
    const answer = await this.deps.api
      .knock(this.deps.link, name, this.key, this.answerKey)
      .catch(() => null);
    if (turn !== this.turn) return;
    if (!answer || "error" in answer) {
      // The door itself, so that the button is there again.
      this.show({ at: "door", card: this.card });
      return this.set({
        asking: false,
        problem: answer?.error ?? "NO_ANSWER",
      });
    }
    if ("key" in answer) {
      this.setKey(answer.key);
      const visited = await this.stateNow().catch(() => null);
      if (turn !== this.turn) return;
      this.set({ asking: false });
      if ((visited ?? answer).state === "IN") return this.enter();
      return this.take(
        visited ?? { state: "WAITING", teamIsHere: true },
        false,
      );
    }
    this.set({ asking: false });
    this.take(answer, false);
  }

  /** Says to the invitation if they are coming. True once the server has it. */
  async answer(name: string, said: Answer): Promise<boolean> {
    if (this.state.asking) return false;
    this.turn += 1;
    const { turn } = this;
    this.set({ asking: true, problem: null });
    this.deps.keep.setName(name);
    const given = await this.deps.api
      .answer(this.deps.link, name, said, this.answerKey)
      .catch(() => null);
    this.set({ asking: false });
    if (given && "key" in given) {
      this.setAnswerKey(given.key);
      this.set({ mine: given.mine });
    }
    if (turn !== this.turn) return false;
    // A look that is still on its way knows nothing of this answer.
    this.turn += 1;
    if (!given || "error" in given) {
      this.set({ problem: given?.error ?? "NO_ANSWER" });
      return false;
    }
    this.take(given, false);
    return "key" in given;
  }

  /** Into the call, for somebody who was let in. */
  enter(): void {
    this.turn += 1;
    this.show({ at: "call", card: this.card, room: null });
  }

  /** Out of the call, or off the waiting list. */
  leave(): void {
    const isInCall = this.state.view.at === "call";
    if (this.key) void this.deps.api.leave(this.key);
    this.forget();
    this.show(
      isInCall
        ? { at: "left", why: "YOU", card: this.card }
        : { at: "door", card: this.card },
    );
  }

  /** The call stopped without them leaving it. The server knows why. */
  async ended(end: CallEnd): Promise<void> {
    if (this.state.view.at !== "call") return;
    if (this.isUnloading) {
      this.endMeanwhile = end;
      return;
    }
    this.turn += 1;
    const { turn } = this;
    this.deps.keep.setCall(null);
    const lost = (why: "ELSEWHERE" | "LOST") =>
      this.show({ at: "left", why, card: this.card });
    // Another window has this visit now, and what is said here is said there.
    if (end === "elsewhere") return lost("ELSEWHERE");
    const answer = await this.stateNow().catch(() => null);
    if (turn !== this.turn) return;
    if (!answer || answer.state === "IN") lost("LOST");
    else this.take(answer, true);
  }

  /** One try for a pass. Throws when this visit has none any more. */
  async pass(): Promise<
    Extract<PassGiven, { url: string } | { error: string }>
  > {
    if (!this.key) throw new VisitOver();
    const { turn } = this;
    const answer = await this.deps.api.pass(this.key);
    if ("url" in answer || "error" in answer) return answer;
    if (turn === this.turn) {
      this.take(
        answer.state === "WAITING"
          ? { state: "WAITING", teamIsHere: true }
          : (answer as Visited),
        this.state.view.at === "call",
      );
    }
    throw new VisitOver();
  }

  /** The browser is about to leave the page, but may still stay. */
  unloading(): void {
    this.isUnloading = true;
    this.deps.after(UNLOADS_WITHIN_MS, () => {
      this.isUnloading = false;
      const end = this.endMeanwhile;
      this.endMeanwhile = null;
      if (end) void this.ended(end);
    });
  }

  /** The page goes away, maybe only to load again. */
  closing(): void {
    this.isUnloading = true;
    const { at } = this.state.view;
    // Not from a page that isn't in the call: another one may be.
    if (this.key && /^(waiting|invited|closed|call)$/.test(at))
      this.deps.api.closing(this.key);
  }

  stop(): void {
    this.turn += 1;
    this.cancel();
    this.listeners.clear();
  }

  private stateNow(): Promise<Visited> {
    return this.key
      ? this.deps.api.state(this.key)
      : Promise.resolve({ state: "LEFT" });
  }

  private async askServer(turn: number): Promise<void> {
    const { api, link } = this.deps;
    if (this.state.view.at === "loading") {
      const [looked, visited] = await Promise.all([
        api.look(link, this.answerKey),
        this.key ? this.stateNow() : null,
      ]);
      if (turn !== this.turn) return;
      this.heard(looked);
      if ("title" in looked) this.card = cardOf(looked);
      const isDone =
        !visited || visited.state === "LEFT" || visited.state === "GONE";
      if (isDone) this.forget();
      return this.take(isDone ? looked : visited, false);
    }
    const isInCall = this.state.view.at === "call";
    const visited = this.key ? await this.stateNow() : null;
    if (turn !== this.turn) return;
    // An hour of silence, or a link that was made anew.
    if (!isInCall && visited && /^(LEFT|GONE)$/.test(visited.state)) {
      this.forget();
      return this.askServer(this.turn);
    }
    // Only a look knows what they said to the invitation.
    if (visited && visited.state !== "EARLY")
      return this.take(visited, isInCall);
    const looked = await api.look(link, this.answerKey);
    if (turn !== this.turn) return;
    this.heard(looked);
    this.take(looked, isInCall);
  }

  /** A member may have removed their answer, and then its key is worth nothing. */
  private heard(looked: Looked): void {
    if (looked.state === "GONE") return;
    this.set({ mine: looked.mine ?? null });
    if (!looked.mine && this.answerKey) this.setAnswerKey(null);
  }

  private take(
    answer: Visited | ({ state: "OPEN" } & Card),
    wasIn: boolean,
  ): void {
    if ("title" in answer) this.card = cardOf(answer);
    const { card } = this;
    const { view } = this.state;
    switch (answer.state) {
      case "OPEN":
        return this.show({ at: "door", card });
      case "EARLY":
        // What went wrong with an answer stays there while the page asks on.
        if (view.at !== "invited") return this.show({ at: "invited", card });
        this.set({ view: { at: "invited", card } });
        return this.plan();
      case "WAITING":
        return this.show({
          at: "waiting",
          card,
          teamIsHere: answer.teamIsHere,
        });
      case "IN": {
        this.card = cardOf(answer.room);
        // Whoever waited is let in. A page that is new in this tab asks first.
        const goesIn =
          view.at === "waiting" ||
          view.at === "closed" ||
          view.at === "call" ||
          this.deps.keep.call() !== null;
        return this.show(
          goesIn
            ? { at: "call", card: this.card, room: answer.room }
            : { at: "welcome", card: this.card },
        );
      }
      case "LEFT":
        this.forget();
        return this.show({ at: "left", why: "TEAM", card });
      case "GONE":
        this.forget();
        return this.show({ at: "shut", why: "GONE" });
      case "REFUSED":
      case "REMOVED":
        this.deps.keep.setCall(null);
        return this.show({ at: "shut", why: answer.state });
      default:
        // A visit ends with its call. Who waits for the lock keeps their place.
        if (answer.state === "OVER") this.forget();
        return this.show({
          at: "closed",
          why: answer.state,
          card,
          wasIn: wasIn || (view.at === "closed" && view.wasIn),
        });
    }
  }

  private setKey(key: string | null): void {
    this.key = key;
    this.deps.keep.setKey(key);
  }

  private setAnswerKey(key: string | null): void {
    this.answerKey = key;
    this.deps.keep.setAnswerKey(key);
  }

  private forget(): void {
    this.turn += 1;
    this.setKey(null);
    this.deps.keep.setCall(null);
  }

  private show(view: View): void {
    this.set({ view, problem: null });
    this.plan();
  }

  private set(changes: Partial<VisitState>): void {
    const isNews = Object.entries(changes).some(
      ([name, value]) => this.state[name as keyof VisitState] !== value,
    );
    if (!isNews) return;
    this.state = { ...this.state, ...changes };
    for (const listener of this.listeners) listener();
  }

  /** How long until the next question, or null when there is none to put. */
  private dueIn(): number | null {
    const { view } = this.state;
    switch (view.at) {
      case "loading":
      case "waiting":
        return WAITING_MS;
      case "invited":
        return this.key ? STAY_LISTED_MS : LOOK_AGAIN_MS;
      case "closed":
        if (view.why === "LOCKED" && this.key) return WAITING_MS;
        return view.why === "LOCKED" || this.key
          ? STAY_LISTED_MS
          : LOOK_AGAIN_MS;
      case "call":
        return IN_CALL_MS;
      default:
        return null;
    }
  }

  private plan(): void {
    this.cancel();
    const due = this.dueIn();
    if (due === null) return;
    this.cancel = this.deps.after(due, () => {
      // Nobody looks, and nobody waits for them: it can wait too.
      if (this.deps.isHidden() && !this.key) return;
      void this.refresh();
    });
  }
}

/** There is nothing to connect to any more. The page says why. */
export class VisitOver extends Error {}

const cardOf = ({ title, startsAt, endsAt, allDay, repeats }: Card): Card => ({
  ...{ title, startsAt, endsAt, allDay },
  ...(repeats ? { repeats } : {}),
});
