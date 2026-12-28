/** Every way through the door, against a server of the test's own. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  NoAnswer,
  type Changed,
  type Knocked,
  type Looked,
  type PassGiven,
  type Visited,
} from "./guest-api.js";
import { keepFor } from "./keep.js";
import { Visit, VisitOver } from "./visit.js";

const LINK = "AAAABBBBCCCCDDDD.seal";
const card = {
  ...{ title: "Planning", startsAt: null, endsAt: null, allDay: false },
};
const room = {
  ...{ ...card, locked: false, hand: false, chat: [], raisedHands: [] },
  you: { callId: "g_1", name: "Anna" },
  people: [],
};
const WAITS: Visited = { state: "WAITING", teamIsHere: true };
const IN: Visited = { state: "IN", room };

const store = () => {
  const kept = new Map<string, string>();
  return {
    getItem: (name: string) => kept.get(name) ?? null,
    setItem: (name: string, value: string) => void kept.set(name, value),
    removeItem: (name: string) => void kept.delete(name),
  };
};

/** What the server says now, and what it was asked. */
let says: {
  look: Looked;
  knock: Knocked;
  state: Visited;
  pass: PassGiven;
  change: Changed;
};
let isAway: boolean;
let asked: string[];
let local: ReturnType<typeof store>;
let tab: ReturnType<typeof store>;
let hidden: boolean;
let due: { ms: number; run: () => void } | null;
let visit: Visit;

const answer = async <T>(what: string, value: T): Promise<T> => {
  asked.push(what);
  await Promise.resolve();
  if (isAway) throw new NoAnswer();
  return value;
};
const load = async () => {
  due = null;
  visit = new Visit({
    link: LINK,
    keep: keepFor(LINK, local, tab),
    isHidden: () => hidden,
    after: (ms, run) => {
      const mine = { ms, run };
      due = mine;
      return () => {
        if (due === mine) due = null;
      };
    },
    api: {
      look: () => answer("look", says.look),
      knock: (_link, name, key) => answer(`knock ${name} ${key}`, says.knock),
      state: (key) => answer(`state ${key}`, says.state),
      pass: (key) => answer(`pass ${key}`, says.pass),
      leave: async (key) => void asked.push(`leave ${key}`),
      closing: (key) => void asked.push(`closing ${key}`),
      chat: (key, text) => answer(`chat ${key} ${text}`, says.change),
      hand: (key, raised) => answer(`hand ${key} ${raised}`, says.change),
    },
  });
  await visit.refresh();
};
/** The next question is due. */
const next = async () => {
  asked.length = 0;
  due?.run();
  await vi.waitFor(() => expect(due).not.toBeNull());
};
const view = () => visit.get().view;
const letIn = async () => {
  await load();
  await visit.ask("Anna");
  says.state = IN;
  await next();
};

beforeEach(() => {
  says = {
    look: { state: "OPEN", ...card },
    knock: { state: "WAITING", key: "k1" },
    state: WAITS,
    pass: { url: "wss://x", token: "t" },
    change: IN,
  };
  isAway = hidden = false;
  asked = [];
  local = store();
  tab = store();
});

describe("a new guest", () => {
  it("sees the meeting, asks, waits and is let in", async () => {
    await load();
    expect(view()).toEqual({ at: "door", card });
    expect(asked).toEqual(["look"]);
    expect(due).toBeNull();

    says.state = { state: "WAITING", teamIsHere: false };
    await visit.ask("Anna");
    expect(view()).toEqual({ at: "waiting", card, teamIsHere: false });
    expect(due?.ms).toBe(3000);
    says.state = WAITS;
    await next();
    expect(asked).toEqual(["state k1"]);
    expect(view()).toMatchObject({ teamIsHere: true });
    says.state = IN;
    await next();
    expect(view()).toEqual({ at: "call", card, room });
    expect(due?.ms).toBe(60_000);
  });

  it.each([
    [{ state: "GONE" }, { at: "shut", why: "GONE" }, null],
    [{ state: "EARLY", ...card }, { at: "closed", why: "EARLY" }, 30_000],
    [{ state: "OVER", ...card }, { at: "closed", why: "OVER" }, 30_000],
    [{ state: "LOCKED", ...card }, { at: "closed", why: "LOCKED" }, 10_000],
  ] as const)("%o", async (looked, shown, again) => {
    says.look = looked;
    await load();
    expect(view()).toMatchObject(shown);
    expect(due?.ms ?? null).toBe(again);
  });

  it("finds the door open when it is time, without loading again", async () => {
    says.look = { state: "EARLY", ...card };
    await load();
    says.look = { state: "OPEN", ...card };
    due?.run();
    await vi.waitFor(() => expect(view().at).toBe("door"));
  });

  it("isn't asked about while nobody looks at the page", async () => {
    says.look = { state: "EARLY", ...card };
    await load();
    asked.length = 0;
    hidden = true;
    due?.run();
    await Promise.resolve();
    expect(asked).toEqual([]);
    hidden = false;
    await visit.refresh();
    expect(asked).toEqual(["look"]);
  });
});

describe("asking to join", () => {
  it.each(["NAME", "SLOW_DOWN", "FULL"] as const)(
    "%s is said beside the button",
    async (error) => {
      await load();
      says.knock = { error, retryAfter: null };
      await visit.ask("Anna");
      expect(visit.get()).toMatchObject({
        ...{ view: { at: "door" }, problem: error, asking: false },
      });
      says.knock = { state: "WAITING", key: "k1" };
      await visit.ask("Anna");
      expect(visit.get()).toMatchObject({
        ...{ view: { at: "waiting" }, problem: null },
      });
    },
  );

  it("can be done again when the server didn't answer", async () => {
    await load();
    isAway = true;
    await visit.ask("Anna");
    expect(visit.get()).toMatchObject({ problem: "NO_ANSWER", asking: false });
  });

  it("shows a door that has closed meanwhile", async () => {
    await load();
    says.knock = { state: "LOCKED", ...card };
    await visit.ask("Anna");
    expect(view()).toMatchObject({ at: "closed", why: "LOCKED" });
    expect(visit.get().asking).toBe(false);
  });

  it("goes straight in when they were let in before", async () => {
    await load();
    says.knock = { state: "IN", key: "k1" };
    says.state = IN;
    await visit.ask("Anna");
    expect(view().at).toBe("call");
  });
});

describe("waiting", () => {
  beforeEach(async () => {
    await load();
    await visit.ask("Anna");
  });

  it("goes on in a hidden tab", async () => {
    hidden = true;
    await next();
    expect(asked).toEqual(["state k1"]);
  });

  it("goes on when the connection is back", async () => {
    isAway = true;
    await next();
    expect(visit.get()).toMatchObject({
      ...{ isOffline: true, view: { at: "waiting" } },
    });
    isAway = false;
    await next();
    expect(visit.get().isOffline).toBe(false);
  });

  it("keeps the place behind a locked door", async () => {
    says.state = { state: "LOCKED", ...card };
    await next();
    expect(view()).toMatchObject({ at: "closed", why: "LOCKED" });
    expect(due?.ms).toBe(3000);
    says.state = IN;
    await next();
    expect(view().at).toBe("call");
  });

  it("is over when the team says no, also after a reload", async () => {
    says.state = { state: "REFUSED" };
    due?.run();
    await vi.waitFor(() =>
      expect(view()).toEqual({ at: "shut", why: "REFUSED" }),
    );
    expect(due).toBeNull();
    await load();
    expect(view()).toEqual({ at: "shut", why: "REFUSED" });
  });

  it("can be given up, and an answer that comes late changes nothing", async () => {
    says.state = IN;
    due?.run();
    visit.leave();
    expect(asked.at(-1)).toBe("leave k1");
    await new Promise((done) => setTimeout(done));
    expect(view()).toEqual({ at: "door", card });
    expect(local.getItem("calendar:guest:visit:AAAABBBBCCCCDDDD")).toBeNull();
  });

  it("begins anew at the door after an hour of silence", async () => {
    says.state = { state: "LEFT" };
    due?.run();
    await vi.waitFor(() => expect(view().at).toBe("door"));
  });
});

describe("loading the page again", () => {
  it("goes on waiting", async () => {
    await load();
    await visit.ask("Anna");
    asked.length = 0;
    await load();
    expect(asked.sort()).toEqual(["look", "state k1"]);
    expect(view()).toEqual({ at: "waiting", card, teamIsHere: true });
  });

  it("goes back into the call, without knocking", async () => {
    await letIn();
    keepFor(LINK, local, tab).setCall({ micOn: false, cameraOn: true });
    await load();
    expect(view().at).toBe("call");
    expect(keepFor(LINK, local, tab).call()).toEqual({
      ...{ micOn: false, cameraOn: true },
    });
  });

  it("asks first in another tab, as nobody knows what is on there", async () => {
    await letIn();
    tab = store();
    await load();
    expect(view()).toEqual({ at: "welcome", card });
    visit.enter();
    expect(view().at).toBe("call");
  });

  it("begins anew with a visit that is over", async () => {
    await letIn();
    for (const state of ["LEFT", "GONE"] as const) {
      local.setItem("calendar:guest:visit:AAAABBBBCCCCDDDD", "k1");
      says.state = { state };
      await load();
      expect(view()).toEqual({ at: "door", card });
      expect(local.getItem("calendar:guest:visit:AAAABBBBCCCCDDDD")).toBeNull();
    }
  });
});

describe("the end of the call", () => {
  beforeEach(letIn);

  it("by leaving: they have to ask again", async () => {
    visit.leave();
    expect(view()).toEqual({ at: "left", why: "YOU", card });
    expect(asked.at(-1)).toBe("leave k1");
    says.state = WAITS;
    await visit.ask("Anna");
    expect(asked).toContain("knock Anna null");
    expect(view().at).toBe("waiting");
  });

  it.each([
    [{ state: "REMOVED" }, { at: "shut", why: "REMOVED" }],
    [{ state: "GONE" }, { at: "shut", why: "GONE" }],
    [{ state: "LEFT" }, { at: "left", why: "TEAM" }],
    [
      { state: "OVER", ...card },
      { at: "closed", why: "OVER", wasIn: true },
    ],
    [IN, { at: "left", why: "LOST" }],
  ] as const)(
    "LiveKit puts them out, and the server says %o",
    async (state, shown) => {
      says.state = state;
      await visit.ended("removed");
      expect(view()).toMatchObject(shown);
    },
  );

  it("in another window: this one asks nothing and says no goodbye", async () => {
    asked.length = 0;
    await visit.ended("elsewhere");
    expect(view()).toMatchObject({ at: "left", why: "ELSEWHERE" });
    visit.closing();
    expect(asked).toEqual([]);
    visit.enter();
    expect(view().at).toBe("call");
  });

  it("is noticed even if LiveKit says nothing", async () => {
    says.state = { state: "REMOVED" };
    due?.run();
    await vi.waitFor(() => expect(view().at).toBe("shut"));
  });

  it("isn't taken for a lost call when the page loads again", async () => {
    // The browser announces it, LiveKit hangs up, and a slow server lets
    // the old page live on for a while.
    keepFor(LINK, local, tab).setCall({ micOn: true, cameraOn: false });
    asked.length = 0;
    visit.unloading();
    await visit.ended("lost");
    expect(view().at).toBe("call");
    visit.closing();
    expect(asked).toEqual(["closing k1"]);
    await load();
    expect(view().at).toBe("call");
  });

  it("is told after all when the page stays", async () => {
    visit.unloading();
    const { run } = due!;
    await visit.ended("lost");
    run();
    await vi.waitFor(() =>
      expect(view()).toMatchObject({ at: "left", why: "LOST" }),
    );
  });

  it("closing the page says so, and the page of somebody at the door doesn't", async () => {
    visit.closing();
    expect(asked.at(-1)).toBe("closing k1");
    visit.leave();
    asked.length = 0;
    visit.closing();
    expect(asked).toEqual([]);
  });
});

describe("a pass", () => {
  beforeEach(letIn);

  it("is given, or there is somebody to wait for", async () => {
    expect(await visit.pass()).toMatchObject({ token: "t" });
    says.pass = { error: "NOBODY_HERE", retryAfter: 3 };
    expect(await visit.pass()).toMatchObject({ error: "NOBODY_HERE" });
    expect(view().at).toBe("call");
  });

  it("isn't given any more, and the page says why", async () => {
    says.pass = { state: "REMOVED" };
    await expect(visit.pass()).rejects.toBeInstanceOf(VisitOver);
    expect(view()).toEqual({ at: "shut", why: "REMOVED" });
  });
});

describe("messages and hands", () => {
  const line = (text: string) => ({
    ...{ id: text, callId: "g_1", name: "Anna", text, isGuest: true },
    at: "2027-03-02T14:00:00.000Z",
  });
  const withLines = (...texts: string[]): Visited => ({
    ...{ state: "IN", room: { ...room, chat: texts.map(line) } },
  });
  const shown = () => {
    const now = view();
    return now.at === "call" && now.room?.chat.map(({ text }) => text);
  };
  beforeEach(letIn);

  it("are on the page as soon as the server has them", async () => {
    asked.length = 0;
    says.change = withLines("Hello");
    expect(await visit.say("Hello")).toBeNull();
    expect(await visit.raiseHand(true)).toBeNull();
    expect(asked).toEqual(["chat k1 Hello", "hand k1 true"]);
    expect(shown()).toEqual(["Hello"]);
    expect(due?.ms).toBe(60_000);
  });

  it("say why they didn't work, and the call goes on", async () => {
    says.change = { error: "TOO_FAST", retryAfter: 10 };
    expect(await visit.say("Hello")).toMatch(/too fast/);
    says.change = { error: "NOT_IN_CALL", retryAfter: 3 };
    expect(await visit.raiseHand(true)).toMatch(/aren't connected/);
    isAway = true;
    expect(await visit.say("Hello")).toMatch(/wasn't sent/);
    expect(await visit.raiseHand(true)).toMatch(/didn't work/);
    expect(view().at).toBe("call");
  });

  it("notice that the guest was removed", async () => {
    says.change = { state: "REMOVED" };
    await visit.say("Hello");
    expect(view()).toEqual({ at: "shut", why: "REMOVED" });
  });

  it("aren't lost to an older answer that comes later", async () => {
    let old: (answer: Visited) => void = () => undefined;
    const slow = new Promise<Visited>((done) => (old = done));
    vi.spyOn(visit["deps"].api, "state").mockReturnValueOnce(slow);
    visit.news();
    says.change = says.state = withLines("Hello");
    await visit.say("Hello");
    old(withLines());
    await vi.waitFor(() => expect(asked.at(-1)).toBe("state k1"));
    expect(shown()).toEqual(["Hello"]);
  });

  it("news are asked for at once, and once more if they came meanwhile", async () => {
    asked.length = 0;
    visit.news();
    visit.news();
    visit.news();
    await vi.waitFor(() => expect(asked).toEqual(["state k1", "state k1"]));
    await new Promise((done) => setTimeout(done));
    expect(asked).toHaveLength(2);
  });

  it("asks nothing for news once the call is over", async () => {
    visit.leave();
    asked.length = 0;
    visit.news();
    expect(asked).toEqual([]);
  });
});
