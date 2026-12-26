import { describe, expect, it } from "vitest";
import {
  can,
  conflictAt,
  eventSummary,
  hasMeeting,
  humanDuration,
  localDateTimeToIso,
  nextRoundTime,
  overlaps,
  validRange,
} from "./schedule.js";

describe("calendar schedule helpers", () => {
  it("checks role permissions", () => {
    expect(can("OWNER", "manageSettings", false)).toBe(true);
    expect(can("ADMIN", "manageMembers", false)).toBe(true);
    expect(can("MEMBER", "manageSettings", false)).toBe(false);
    expect(can("GUEST", "editOwnEvent", true)).toBe(false);
    expect(can("MEMBER", "editOwnEvent", true)).toBe(true);
    expect(can("MEMBER", "joinRoom", false)).toBe(true);
  });

  it("detects overlap and invalid ranges", () => {
    expect(
      overlaps(
        "2027-01-02T10:00:00Z",
        "2027-01-02T11:00:00Z",
        "2027-01-02T10:30:00Z",
        "2027-01-02T12:00:00Z",
      ),
    ).toBe(true);
    expect(
      overlaps(
        "2027-01-02T10:00:00Z",
        "2027-01-02T11:00:00Z",
        "2027-01-02T11:00:00Z",
        "2027-01-02T12:00:00Z",
      ),
    ).toBe(false);
    expect(validRange("2027-01-02T11:00:00Z", "2027-01-02T10:00:00Z")).toBe(
      false,
    );
  });

  it("finds planned conflicts only", () => {
    const events = [
      {
        startAt: "2027-01-02T10:00:00Z",
        endAt: "2027-01-02T11:00:00Z",
        status: "CANCELLED",
      },
      {
        startAt: "2027-01-02T11:30:00Z",
        endAt: "2027-01-02T12:00:00Z",
        status: "PLANNED",
      },
    ];
    expect(
      conflictAt(events, "2027-01-02T10:30:00Z", "2027-01-02T11:15:00Z"),
    ).toBeNull();
    expect(
      conflictAt(events, "2027-01-02T11:00:00Z", "2027-01-02T12:00:00Z"),
    ).toBe("2027-01-02T11:30:00Z");
  });

  it("formats durations, rounds times, and detects meetings", () => {
    expect(humanDuration(45 * 60_000)).toBe("45m");
    expect(humanDuration(90 * 60_000)).toBe("1h 30m");
    expect(nextRoundTime(new Date("2027-01-02T10:01:00Z")).toISOString()).toBe(
      "2027-01-02T10:30:00.000Z",
    );
    expect(hasMeeting("room-1")).toBe(true);
    expect(hasMeeting(null)).toBe(false);
    expect(localDateTimeToIso("2027-01-02", "09:30")).toContain("2027-01-02");
    expect(
      eventSummary(" Sync ", "2027-01-02T10:00:00Z", "2027-01-02T11:00:00Z"),
    ).toBe("Sync · 10:00–11:00");
  });
});
