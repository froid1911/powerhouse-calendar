import { expect, it } from "vitest";
import { messageOfView, PROBLEMS, tabTitle } from "./words.js";
import type { View } from "./visit.js";

const now = new Date(2027, 2, 2, 12, 0);
const card = {
  title: "Planning",
  startsAt: new Date(2027, 2, 3, 15, 0).toISOString(),
  endsAt: new Date(2027, 2, 3, 16, 0).toISOString(),
  allDay: false,
};
const VIEWS: View[] = [
  ...(["EARLY", "OVER", "LOCKED"] as const).flatMap((why) =>
    [true, false].map((wasIn) => ({
      ...{ at: "closed" as const, why, card, wasIn },
    })),
  ),
  ...(["YOU", "TEAM", "ELSEWHERE", "LOST"] as const).map((why) => ({
    ...{ at: "left" as const, why, card },
  })),
  ...(["REFUSED", "REMOVED", "GONE"] as const).map((why) => ({
    ...{ at: "shut" as const, why },
  })),
];

it("has words for every end, without ours", () => {
  const said = VIEWS.map((view) => messageOfView(view, now));
  for (const message of said)
    expect(message?.title && message.text).toBeTruthy();
  expect(JSON.stringify([said, PROBLEMS])).not.toMatch(
    /switchboard|livekit|renown|key|token|undefined|null/i,
  );
});

it("says when an early guest can come back", () => {
  expect(
    messageOfView({ at: "closed", why: "EARLY", card, wasIn: false }, now)
      ?.text,
  ).toMatch(/^The meeting is tomorrow, .+ You can ask to join from tomorrow, /);
});

it("offers to ask again, or to go back in without asking", () => {
  const action = (why: "YOU" | "TEAM" | "ELSEWHERE" | "LOST") =>
    messageOfView({ at: "left", why, card }, now)?.action;
  expect([action("YOU"), action("TEAM")]).toEqual(["ask", "ask"]);
  expect([action("ELSEWHERE"), action("LOST")]).toEqual(["enter", "enter"]);
});

it("tells somebody in another tab that they are in", () => {
  const at = (view: View, isHidden = true) => tabTitle(view, isHidden);
  expect(at({ at: "waiting", card, teamIsHere: true })).toBe(
    "Waiting… Planning",
  );
  expect(at({ at: "call", card, room: null })).toBe(
    "● You're in the call: Planning",
  );
  expect(at({ at: "call", card, room: null }, false)).toBe("Planning");
  expect(at({ at: "shut", why: "REFUSED" })).toBe("The team didn't let you in");
});
