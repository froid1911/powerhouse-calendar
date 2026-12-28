import { afterEach, expect, it, vi } from "vitest";
import { CalendarApi } from "./api.js";
import { copyText } from "./copy.js";

vi.mock("@powerhousedao/reactor-browser", () => ({
  ambientRenownTokenProvider: async () => undefined,
}));
afterEach(() => {
  vi.unstubAllGlobals();
});

const LINK = "/api/@froid1911/powerhouse-calendar/call#id.seal";

it("puts this Switchboard's address before the link's path", async () => {
  const asked: string[] = [];
  const answers: unknown[] = [
    ...[null, { path: LINK, madeBy: "a", madeByName: "Ada" }, true],
  ];
  vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
    asked.push((JSON.parse(init.body) as { query: string }).query);
    return Response.json({ data: { answer: answers.shift() } });
  });
  const api = new CalendarApi("https://sb.example/graphql", "d", "me");
  expect(await api.guestLink("r")).toBeNull();
  expect(await api.makeGuestLink("r")).toEqual({
    url: `https://sb.example${LINK}`,
    ...{ madeBy: "a", madeByName: "Ada" },
  });
  expect(await api.stopGuestLink("r")).toBe(true);
  // A plain yes or no has no fields to choose from.
  expect(asked[2]).toMatch(/calendarStopGuestLink\([^)]*\) }$/);
});

it("copies a text that comes later, also where a promise isn't taken", async () => {
  const copied: string[] = [];
  const writeText = async (text: string) => void copied.push(text);
  const write = async ([item]: Array<{ blob: Promise<Blob> }>) =>
    void copied.push(`early ${await (await item.blob).text()}`);
  vi.stubGlobal(
    "ClipboardItem",
    class {
      blob: Promise<Blob>;
      constructor(data: Record<string, Promise<Blob>>) {
        this.blob = data["text/plain"];
      }
    },
  );
  vi.stubGlobal("navigator", { clipboard: { write, writeText } });
  await copyText(Promise.resolve("one"));
  vi.stubGlobal("navigator", {
    clipboard: { write: () => Promise.reject(new Error("no")), writeText },
  });
  await copyText(Promise.resolve("two"));
  await copyText("three");
  expect(copied).toEqual(["early one", "two", "three"]);
  await expect(
    copyText(Promise.reject(new Error("This meeting is over."))),
  ).rejects.toThrow("over");
});
