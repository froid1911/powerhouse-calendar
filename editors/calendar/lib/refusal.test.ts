import { afterEach, expect, it, vi } from "vitest";
import { CalendarApi, refusalOf } from "./api.js";
import { plainError } from "./plain-error.js";

vi.mock("@powerhousedao/reactor-browser", () => ({
  ambientRenownTokenProvider: async () => undefined,
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** What a person reads when the calendar can't be loaded */
const readWhen = async (answer: () => Promise<Response>) => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", answer);
  const api = new CalendarApi("https://x.test/graphql", "drive", "me");
  const error: unknown = await api.get().catch((cause: unknown) => cause);
  return plainError(error, "load the calendar");
};

it("says what the reader can do about it", async () => {
  expect(
    await readWhen(() => Promise.reject(new TypeError("Failed to fetch"))),
  ).toBe("We couldn't load the calendar. Check your connection and try again.");
  expect(
    await readWhen(async () => new Response("<html>", { status: 502 })),
  ).toBe("We couldn't load the calendar. Please try again in a moment.");
  expect(await readWhen(async () => new Response("", { status: 404 }))).toMatch(
    /^The calendar isn't available here yet\./,
  );
});

it("puts a refusal into the reader's words", () => {
  const no = "Forbidden: insufficient permissions";
  expect(refusalOf(`${no} to change this event`)).toBe(
    "You don't have permission to change this event.",
  );
  expect(refusalOf(`${no} until you sign in`)).toBe("Please sign in again.");
  // A document is nothing that people know: plainError says it for them.
  expect(refusalOf(`${no} to read this document`)).toContain(no);
  expect(refusalOf("The meeting is locked.")).toBe("The meeting is locked.");
});
