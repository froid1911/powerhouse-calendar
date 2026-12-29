/** What the team sees of guests, and what a guest's page has of it. */
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { RoomGuest } from "../../lib/api.js";
import { knockText, ringFor } from "../../lib/guests.js";
import type { Person } from "../../lib/livekit.js";
import type {
  CallActions,
  RoomInCall,
  TeamActions,
} from "../../lib/meeting-host.js";
import { SidePanel, type Panel } from "./SidePanel.js";
import { VideoTile } from "./VideoTile.js";
import { WaitingCard } from "./Waiting.js";

// Without a page there is no store to follow.
vi.mock("../../lib/call/voice-options.js", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("../../lib/call/voice-options.js")>();
  return { ...original, useVoiceOptions: original.voiceOptions.get };
});

const guest = (name: string, more: Partial<RoomGuest> = {}): RoomGuest => ({
  ...{ id: `g_${name}`, name, state: "WAITING", sameName: false, ...more },
});
const person = (id: string, name: string): Person => ({
  ...{ id, name, isLocal: false, isGuest: id.startsWith("g_") },
  ...{ micOn: true, speaking: false, weakConnection: false },
  ...{ camera: null, screen: null },
});
const room: RoomInCall = {
  ...{ id: "room-1", title: "Standup", hostId: "ola", locked: false },
  ...{ allowGuests: true, raisedHands: ["g_Bo"] },
  guests: [guest("Anna"), guest("Bo", { state: "IN", sameName: true })],
  chat: [
    {
      ...{ id: "1", authorId: "g_Bo", authorName: "Bo (guest)" },
      ...{ text: "<img src=x>", at: "2027-03-02T14:00:00.000Z" },
    },
  ],
};
const nothing = () => undefined;
const does: CallActions = {
  sendChat: async () => null,
  setHand: async () => null,
  longest: 500,
};
const controls = {
  ...{ link: null, load: nothing },
  copy: async () => undefined,
  stop: async () => true,
};
const team: TeamActions = {
  ...{ link: "https://connect.example/d/calendar?meet=room-1" },
  ...{ copyLink: nothing, guestLink: controls, answer: async () => true },
  ...{ remove: nothing, lowerHand: nothing, lock: nothing },
  allowGuests: nothing,
};
const panel = (
  which: Panel,
  more: { room?: RoomInCall; team?: TeamActions | null; isHost?: boolean } = {},
) =>
  renderToString(
    <SidePanel
      panel={which}
      room={more.room ?? room}
      people={[person("ola", "Ola"), person("g_Bo", "Bo")]}
      myId="ola"
      isHost={more.isHost ?? true}
      does={does}
      team={more.team === undefined ? team : more.team}
      onClose={nothing}
    />,
  );
const card = (...waiting: RoomGuest[]) =>
  renderToString(
    <WaitingCard
      waiting={waiting}
      onAnswer={async () => true}
      onShow={nothing}
    />,
  );

describe("the card of who waits", () => {
  it("has both answers for one, and names them in the buttons", () => {
    const html = card(guest("Anna"));
    expect(html).toContain("Anna wants to join");
    expect(html).toContain('aria-label="Let Anna in"');
    expect(html).toContain('aria-label="Refuse Anna"');
    expect(html).not.toContain("this name too");
  });

  it("warns when a member has the same name", () => {
    expect(card(guest("Ola", { sameName: true }))).toContain("this name too");
  });

  it("says what this browser answered to the invitation, and as whom", () => {
    expect(card(guest("Anna", { answer: "YES" }))).toContain(
      ">Said yes to the invitation<",
    );
    expect(
      card(guest("Ben", { answer: "MAYBE", answeredAs: "Anna" })),
    ).toContain(">Said maybe to the invitation as Anna<");
    expect(card(guest("Anna", { answer: null }))).not.toContain("invitation");
  });

  it("leads to the list for several, and lets nobody in by itself", () => {
    const html = card(guest("Anna"), guest("Bo"), guest("Cleo"));
    expect(html).toContain("3 people are waiting");
    expect(html).toContain("Show them");
    expect(html).not.toContain("Let in");
  });

  it("isn't there when nobody waits", () => {
    expect(card()).toBe("");
    expect(knockText([])).toBeNull();
  });
});

it("rings once for each who is new", () => {
  const ring = vi.fn();
  ringFor([], ring);
  expect(ring).not.toHaveBeenCalled();
  ringFor([guest("New 1"), guest("New 2")], ring);
  ringFor([guest("New 2")], ring);
  expect(ring).toHaveBeenCalledTimes(1);
  ringFor([guest("New 2"), guest("New 3")], ring);
  expect(ring).toHaveBeenCalledTimes(2);
});

describe("the list of people", () => {
  it("begins with who waits, and marks the guests", () => {
    const html = panel("people");
    expect(html.indexOf("Anna")).toBeLessThan(html.indexOf(">Ola"));
    expect(html).toContain("In the call");
    expect(html.match(/>Guest</g)).toHaveLength(1);
    expect(html).toContain("A member has this name too");
  });

  it("says of who waits what they answered to the invitation", () => {
    const guests = [guest("Anna", { answer: "NO" }), guest("Bo")];
    const html = panel("people", { room: { ...room, guests } });
    expect(html.match(/to the invitation/g)).toHaveLength(1);
    expect(html).toContain(">Said no to the invitation<");
  });

  it("lets a host remove a guest and lower their hand, as with members", () => {
    expect(panel("people")).toContain("Remove Bo from the call");
    expect(panel("people")).toContain("Lower Bo&#x27;s hand");
    const html = panel("people", { isHost: false });
    expect(html).not.toContain("Remove");
    expect(html).toContain('aria-label="Let Anna in"');
  });
});

describe("the details", () => {
  it("have a link for the team and one for guests", () => {
    const html = panel("info");
    expect(html).toContain("For the team");
    expect(html).toContain("For guests");
    expect(html).toContain("Copy guest link");
  });

  it("offer no guest link to whoever may not invite, or when they are off", () => {
    expect(panel("info", { team: { ...team, guestLink: null } })).not.toContain(
      "For guests",
    );
    const off = panel("info", { room: { ...room, allowGuests: false } });
    expect(off).toContain("Guests are switched off");
    expect(off).not.toContain("Copy guest link");
  });

  it("say who made the link", () => {
    const made = (madeBy: string) =>
      panel("info", {
        team: {
          ...team,
          guestLink: {
            ...controls,
            link: { url: "https://sb/call#a.b", madeBy, madeByName: "Frank" },
          },
        },
      });
    expect(made("frank")).toMatch(/Made by (<!-- -->)?Frank/);
    expect(made("ola")).toMatch(/Made by (<!-- -->)?you/);
    expect(made("ola")).toContain("Stop the guest link");
  });
});

it("shows a guest's message as text, with their mark", () => {
  const html = panel("chat");
  expect(html).toContain("&lt;img src=x&gt;");
  expect(html).toContain(">Guest<");
  expect(html).not.toContain("(guest)");
});

it("a guest's page has none of the team's buttons", () => {
  for (const which of ["people", "chat", "info"] as const) {
    const html = panel(which, { team: null, isHost: true });
    expect(html).not.toMatch(/Let in|Refuse|Remove|Lower|link|Lock/);
  }
});

it("a guest's picture says that they are one", () => {
  const tile = (who: Person) =>
    renderToString(
      <VideoTile
        person={who}
        handRaised={false}
        pinned={false}
        place={{ left: 0, top: 0, width: 320, height: 180 }}
      />,
    );
  expect(tile(person("g_Bo", "Bo"))).toContain(">Guest<");
  expect(tile(person("ola", "Ola"))).not.toContain(">Guest<");
});
