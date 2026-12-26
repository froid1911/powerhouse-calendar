import { describe, expect, it } from "vitest";
import { MeetingRoomV1 } from "../../index.js";

const { actions, reducer, utils } = MeetingRoomV1;
type Doc = ReturnType<typeof utils.createDocument>;
function apply(document: Doc, ...list: Parameters<typeof reducer>[1][]): Doc {
  return list.reduce((doc, action) => reducer(doc, action), document);
}
const at = "2027-01-02T10:00:00.000Z";
const base = {
  title: "Daily",
  purpose: "Sync",
  kind: "MEET",
  hostId: "u1",
  locked: false,
  recording: false,
  allowGuests: true,
} as const;

describe("Meeting Room v1", () => {
  it("sets up a room, joins, chats and ends it", () => {
    let document = apply(utils.createDocument(), actions.setUpRoom(base));
    expect(document.state.global.title).toBe("Daily");
    document = apply(
      document,
      actions.joinRoom({
        id: "u1",
        name: "Ada",
        role: "OWNER",
        canVideo: true,
        canScreen: true,
        canRecord: true,
        joinedAt: at,
      }),
    );
    document = apply(
      document,
      actions.addChatLine({
        id: "line-1",
        authorId: "u1",
        authorName: "Ada",
        text: " Hi ",
        at,
      }),
    );
    expect(document.state.global.members).toHaveLength(1);
    expect(document.state.global.chat[0].text).toBe("Hi");
    document = apply(document, actions.raiseHand({ id: "u1" }));
    expect(document.state.global.raisedHands).toEqual(["u1"]);
    document = apply(document, actions.lowerHand({ id: "u1" }));
    expect(document.state.global.raisedHands).toEqual([]);
    document = apply(
      document,
      actions.endRoom({ endedAt: "2027-01-02T11:00:00.000Z" }),
    );
    expect(document.state.global.endedAt).toBe("2027-01-02T11:00:00.000Z");
  });

  it("refuses joining a locked room", () => {
    let document = apply(
      utils.createDocument(),
      actions.setUpRoom({ ...base, locked: true }),
    );
    document = apply(
      document,
      actions.joinRoom({
        id: "u2",
        name: "Grace",
        role: "MEMBER",
        canVideo: true,
        canScreen: true,
        canRecord: false,
        joinedAt: at,
      }),
    );
    expect(document.operations.global.at(-1)?.error).toBe(
      "The room is locked.",
    );
    document = apply(
      utils.createDocument(),
      actions.setUpRoom({ ...base, title: " " }),
    );
    expect(document.operations.global.at(-1)?.error).toBe(
      "A room needs a title.",
    );
  });

  it("lets the first participant start a room", () => {
    let document = apply(
      utils.createDocument(),
      actions.setUpRoom({ ...base, hostId: null }),
    );
    document = apply(
      document,
      actions.joinRoom({
        id: "u1",
        name: "Ada",
        role: "MEMBER",
        canVideo: true,
        canScreen: true,
        canRecord: false,
        joinedAt: at,
      }),
    );
    expect(document.state.global).toMatchObject({
      hostId: null,
      startedBy: "u1",
      startedAt: at,
    });
    expect(document.state.global.members).toHaveLength(1);
  });

  it("updates room settings, starts and ends calls, manages people and chat", () => {
    let document = apply(
      utils.createDocument(),
      actions.setUpRoom({ ...base, purpose: null }),
      actions.updateRoom({
        title: "Stand-up",
        purpose: " Daily ",
        kind: "PHONE",
        locked: false,
        recording: true,
        allowGuests: false,
      }),
      actions.joinRoom({
        id: "u1",
        name: " Ada ",
        role: "OWNER",
        canVideo: true,
        canScreen: true,
        canRecord: true,
        joinedAt: at,
      }),
      actions.joinRoom({
        id: "u2",
        name: " Grace ",
        role: "MEMBER",
        canVideo: true,
        canScreen: true,
        canRecord: false,
        joinedAt: at,
      }),
    );
    expect(document.state.global).toMatchObject({
      title: "Stand-up",
      purpose: "Daily",
      kind: "PHONE",
      locked: false,
      recording: true,
      allowGuests: false,
    });
    expect(document.state.global.members.map((member) => member.name)).toEqual([
      "Ada",
      "Grace",
    ]);
    document = apply(
      document,
      actions.joinRoom({
        id: "u2",
        name: "Grace",
        role: "MEMBER",
        canVideo: true,
        canScreen: true,
        canRecord: false,
        joinedAt: at,
      }),
    );
    expect(document.operations.global.at(-1)?.error).toBe(
      "They are in the room already.",
    );
    document = apply(
      document,
      actions.updateRoom({ title: " ", purpose: null }),
    );
    expect(document.operations.global.at(-1)?.error).toBe(
      "A room needs a title.",
    );
    document = apply(document, actions.updateRoom({ locked: true }));
    document = apply(
      document,
      actions.startRoom({ startedBy: "u1", startedAt: at }),
    );
    expect(document.state.global.startedBy).toBe("u1");
    document = apply(
      document,
      actions.joinRoom({
        id: "u1",
        name: " Ada ",
        role: "OWNER",
        canVideo: true,
        canScreen: true,
        canRecord: true,
        joinedAt: at,
      }),
    );
    expect(document.operations.global.at(-1)?.error).toBe(
      "They are in the room already.",
    );
    document = apply(
      document,
      actions.joinRoom({
        id: "u3",
        name: " ",
        role: "MEMBER",
        canVideo: false,
        canScreen: false,
        canRecord: false,
        joinedAt: at,
      }),
    );
    expect(document.operations.global.at(-1)?.error).toBe(
      "The room is locked.",
    );
    document = apply(
      document,
      actions.addChatLine({
        id: "line-1",
        authorId: "u1",
        authorName: "Ada",
        text: " ",
        at,
      }),
    );
    expect(document.operations.global.at(-1)?.error).toBe(
      "A chat line needs text.",
    );
    document = apply(
      document,
      actions.addChatLine({
        id: "line-1",
        authorId: "u9",
        authorName: "Nobody",
        text: "Hello",
        at,
      }),
    );
    expect(document.operations.global.at(-1)?.error).toBe(
      "The author is not in the room.",
    );
    document = apply(
      document,
      actions.addChatLine({
        id: "line-1",
        authorId: "u1",
        authorName: "Ada",
        text: "Hello",
        at,
      }),
    );
    document = apply(
      document,
      actions.addChatLine({
        id: "line-1",
        authorId: "u1",
        authorName: "Ada",
        text: "Again",
        at,
      }),
    );
    expect(document.operations.global.at(-1)?.error).toBe(
      "That chat line already exists.",
    );
    document = apply(document, actions.leaveRoom({ id: "u1" }));
    expect(document.state.global.raisedHands).toEqual([]);
    document = apply(document, actions.leaveRoom({ id: "u1" }));
    expect(document.operations.global.at(-1)?.error).toBe(
      "No member has id u1.",
    );
    document = apply(document, actions.raiseHand({ id: "u1" }));
    expect(document.operations.global.at(-1)?.error).toBe(
      "No member has id u1.",
    );
    document = apply(document, actions.removeChatLine({ id: "line-1" }));
    expect(document.state.global.chat).toEqual([]);
    document = apply(document, actions.removeChatLine({ id: "line-1" }));
    expect(document.operations.global.at(-1)?.error).toBe(
      "No chat line has id line-1.",
    );
    document = apply(
      document,
      actions.endRoom({ endedAt: "2027-01-02T11:00:00.000Z" }),
    );
    expect(document.state.global.endedAt).toBe("2027-01-02T11:00:00.000Z");
    expect(document.state.global).toMatchObject({ members: [], locked: false });
    document = apply(
      document,
      actions.joinRoom({
        id: "u1",
        name: "Ada",
        role: "OWNER",
        canVideo: true,
        canScreen: true,
        canRecord: true,
        joinedAt: at,
      }),
    );
    expect(document.operations.global.at(-1)?.error).toBe(
      "The room has ended.",
    );
    document = apply(
      document,
      actions.addChatLine({
        id: "line-2",
        authorId: "u1",
        authorName: "Ada",
        text: "Late",
        at,
      }),
    );
    expect(document.operations.global.at(-1)?.error).toBe(
      "The room has ended.",
    );
    document = apply(
      document,
      actions.startRoom({ startedBy: "u1", startedAt: at }),
    );
    expect(document.state.global.endedAt).toBeNull();
  });
});
