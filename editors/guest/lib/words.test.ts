import { expect, it } from "vitest";
import {
  answerTitle,
  keptFor,
  messageOfView,
  PROBLEMS,
  tabTitle,
} from "./words.js";
import type { View } from "./visit.js";

const card = {
  title: "Planning",
  startsAt: new Date(2027, 2, 3, 15, 0).toISOString(),
  endsAt: new Date(2027, 2, 3, 16, 0).toISOString(),
  allDay: false,
};
const VIEWS: View[] = [
  ...(["OVER", "LOCKED"] as const).flatMap((why) =>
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
  const said = VIEWS.map((view) => messageOfView(view));
  for (const message of said)
    expect(message?.title && message.text).toBeTruthy();
  expect(JSON.stringify([said, PROBLEMS])).not.toMatch(
    /switchboard|livekit|renown|key|token|undefined|null/i,
  );
});

it("answers an answer, and asks again after a new time", () => {
  const title = (answer: "YES" | "MAYBE" | "NO", isOld = false) =>
    answerTitle({ name: "Anna", answer, isOld });
  expect(title("YES")).toBe("You're coming, Anna");
  expect(title("MAYBE")).toBe("You said maybe");
  expect(title("NO")).toBe("You said no");
  for (const answer of ["YES", "MAYBE"] as const)
    expect(title(answer, true)).toBe(
      "The time has changed. Are you still coming?",
    );
  expect(title("NO", true)).toMatch(/^The time has changed\. Are you coming/);
});

it("says how long a name is kept, as the server does it", () => {
  const every = { every: "WEEKLY", timezone: "UTC" } as const;
  expect(keptFor({})).toMatch(/7 days after the meeting\./);
  expect(keptFor({ repeats: { ...every, until: card.endsAt } })).toMatch(
    /7 days after the last meeting\./,
  );
  expect(keptFor({ repeats: { ...every, until: null } })).toMatch(
    /7 days after the last meeting you opened this link for\./,
  );
});

it("offers to ask again, or to go back in without asking", () => {
  const action = (why: "YOU" | "TEAM" | "ELSEWHERE" | "LOST") =>
    messageOfView({ at: "left", why, card })?.action;
  expect([action("YOU"), action("TEAM")]).toEqual(["ask", "ask"]);
  expect([action("ELSEWHERE"), action("LOST")]).toEqual(["enter", "enter"]);
});

it("tells somebody in another tab that they are in", () => {
  const at = (view: View, isHidden = true) => tabTitle(view, isHidden);
  expect(at({ at: "invited", card })).toBe("Invitation: Planning");
  expect(at({ at: "waiting", card, teamIsHere: true })).toBe(
    "Waiting… Planning",
  );
  expect(at({ at: "call", card, room: null })).toBe(
    "● You're in the call: Planning",
  );
  expect(at({ at: "call", card, room: null }, false)).toBe("Planning");
  expect(at({ at: "shut", why: "REFUSED" })).toBe("The team didn't let you in");
});
