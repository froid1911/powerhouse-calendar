import { expect, it, vi } from "vitest";
import { CalendarApi, type CalendarChange, type GuestAnswer } from "./api.js";
import { countAnswers } from "./answers.js";
import { followAnswers } from "./use-guest-answers.js";

vi.mock("@powerhousedao/reactor-browser", () => ({
  ambientRenownTokenProvider: async () => undefined,
}));

const anna: GuestAnswer = {
  ...{ id: "a_1", name: "Anna", answer: "YES" },
  ...{ sameName: false, isOld: false },
};
const ben: GuestAnswer = { ...anna, id: "a_2", name: "Ben" };
const settled = () => new Promise((done) => setTimeout(done));

/** A server whose answers come when the test says so. */
const stage = () => {
  const open: Array<(answers: GuestAnswer[]) => void> = [];
  const asked: string[] = [];
  const shown: string[] = [];
  let tell: (change: CalendarChange) => void = () => undefined;
  let isHeard = true;
  const reply = (what: string) => {
    asked.push(what);
    return new Promise<GuestAnswer[]>((done) => open.push(done));
  };
  const follow = followAnswers(
    {
      guestAnswers: (roomId) => reply("get " + roomId),
      removeGuestAnswer: (_roomId, id) => reply("remove " + id),
      subscribe: (listener) => {
        tell = listener;
        return () => void (isHeard = false);
      },
    },
    "room-1",
    (answers) => shown.push(answers.map(({ name }) => name).join()),
  );
  const change = (roomId: string | null) => tell({ kind: "X", roomId });
  return { ...{ open, asked, shown, follow, change }, isHeard: () => isHeard };
};

it("shows a new answer without loading the page again", async () => {
  const { open, asked, shown, change } = stage();
  open[0]([anna]);
  await settled();
  change("room-1");
  open[1]([anna, ben]);
  await settled();
  expect(shown).toEqual(["Anna", "Anna,Ben"]);
  // Another meeting says nothing about this one, and a moved event does.
  change("room-2");
  expect(asked).toHaveLength(2);
  change(null);
  expect(asked).toHaveLength(3);
});

it("an older answer of the server that comes late changes nothing", async () => {
  const { open, shown, change } = stage();
  change("room-1");
  open[1]([anna, ben]);
  open[0]([anna]);
  await settled();
  expect(shown).toEqual(["Anna,Ben"]);
});

it("removes one and shows the others", async () => {
  const { open, asked, shown, follow } = stage();
  open[0]([anna, ben]);
  await settled();
  const removing = follow.remove("a_1");
  open[1]([ben]);
  await removing;
  expect(asked).toEqual(["get room-1", "remove a_1"]);
  expect(shown).toEqual(["Anna,Ben", "Ben"]);
});

it("shows nothing any more once the card is closed", async () => {
  const { open, shown, follow, isHeard } = stage();
  follow.stop();
  open[0]([anna]);
  await settled();
  expect(shown).toEqual([]);
  expect(isHeard()).toBe(false);
});

it("asks the server for this room, as this member", async () => {
  const asked: Array<{ query: string; variables: object }> = [];
  vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
    asked.push(JSON.parse(init.body) as (typeof asked)[number]);
    return Response.json({ data: { answers: [anna] } });
  });
  const api = new CalendarApi("https://sb.example/graphql", "d", "me");
  expect(await api.guestAnswers("r")).toEqual([anna]);
  expect(await api.removeGuestAnswer("r", "a_2")).toEqual([anna]);
  const me = { roomId: "r", actorId: "me" };
  expect(asked.map(({ variables }) => variables)).toEqual([
    ...[me, { ...me, answerId: "a_2" }],
  ]);
  expect(asked[0].query).toMatch(/^query.+calendarGuestAnswers\(/);
  expect(asked[1].query).toMatch(/^mutation.+calendarRemoveGuestAnswer\(/);
  vi.unstubAllGlobals();
});

it("counts the answers, and leaves out what nobody said", () => {
  expect(countAnswers(["YES", "YES", null, "YES"])).toBe("3 yes, 1 waiting");
  expect(countAnswers(["MAYBE", "NO"])).toBe("1 no, 1 maybe");
  expect(countAnswers([])).toBe("");
});
