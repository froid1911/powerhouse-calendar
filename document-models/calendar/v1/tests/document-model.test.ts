import { describe, expect, it } from "vitest";
import { CalendarV1 } from "../../index.js";

const { actions, reducer, utils } = CalendarV1;
type Doc = ReturnType<typeof utils.createDocument>;
function apply(document: Doc, ...list: Parameters<typeof reducer>[1][]): Doc {
  return list.reduce((doc, action) => reducer(doc, action), document);
}

describe("Calendar v1", () => {
  it("creates a document with the declared initial state", () => {
    const document = CalendarV1.utils.createDocument();
    expect(document.header.documentType).toBe("calendar/calendar");
    expect(document.state.global.name).toBe("");
    expect(document.state.global.timezone).toBe("UTC");
    expect(document.state.global.events).toEqual([]);
  });

  it("sets calendar name, timezone and duration", () => {
    const document = apply(
      utils.createDocument(),
      actions.setCalendar({
        name: " Team ",
        timezone: "Europe/Berlin",
        defaultDurationMinutes: 45,
      }),
    );
    expect(document.state.global.name).toBe("Team");
    expect(document.state.global.timezone).toBe("Europe/Berlin");
    expect(document.state.global.defaultDurationMinutes).toBe(45);
  });

  it("rejects invalid settings", () => {
    let document = apply(
      utils.createDocument(),
      actions.setCalendar({
        name: " ",
        timezone: "UTC",
        defaultDurationMinutes: 30,
      }),
    );
    expect(document.operations.global.at(-1)?.error).toBe(
      "A calendar needs a name of at most 120 characters.",
    );
    document = apply(
      document,
      actions.setCalendar({
        name: "Team",
        timezone: "",
        defaultDurationMinutes: 30,
      }),
    );
    expect(document.operations.global.at(-1)?.error).toBe(
      "A calendar needs a timezone.",
    );
  });
});
