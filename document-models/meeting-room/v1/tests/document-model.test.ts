import { describe, expect, it } from "vitest";
import { MeetingRoomV1 } from "../../index.js";

describe("Meeting Room v1", () => {
  it("creates a document with declared initial state", () => {
    const document = MeetingRoomV1.utils.createDocument();
    expect(document.header.documentType).toBe("calendar/meeting-room");
    expect(document.state.global.kind).toBe("MEET");
    expect(document.state.global.members).toEqual([]);
  });
});
