import { describe, expect, it } from "vitest";
import { CalendarV1 } from "../../index.js";

const { actions, reducer, utils } = CalendarV1;
type Doc = ReturnType<typeof utils.createDocument>;
function apply(document: Doc, ...list: Parameters<typeof reducer>[1][]): Doc {
  return list.reduce((doc, action) => reducer(doc, action), document);
}
const at = "2027-01-02T10:00:00.000Z";
const manyAttendees = Array.from({ length: 51 }, (_, index) => ({
  id: `extra-${index}`,
  name: `Guest ${index}`,
}));
const baseEvent = {
  id: "evt-1",
  title: "Sync",
  startAt: "2027-01-02T10:00:00.000Z",
  endAt: "2027-01-02T11:00:00.000Z",
  allDay: false,
  createdBy: "u1",
  attendees: [{ id: "u1", name: "Ada" }],
  updatedAt: at,
  allowOverlap: false,
};

describe("Calendar v1 events and members", () => {
  it("adds members, first as owner, and keeps one owner", () => {
    let document = apply(
      utils.createDocument(),
      actions.addMember({
        id: "u1",
        name: "Ada",
        role: "MEMBER",
        avatarColor: null,
        joinedAt: at,
      }),
      actions.addMember({
        id: "u2",
        name: "Grace",
        role: "MEMBER",
        avatarColor: null,
        joinedAt: at,
      }),
    );
    expect(document.state.global.members.map((m) => [m.id, m.role])).toEqual([
      ["u1", "OWNER"],
      ["u2", "MEMBER"],
    ]);
    document = apply(
      document,
      actions.setMemberRole({ id: "u2", role: "ADMIN" }),
    );
    expect(document.state.global.members[1].role).toBe("ADMIN");
    document = apply(document, actions.removeMember({ id: "u1" }));
    expect(document.state.global.members[0].role).toBe("OWNER");
  });

  it("creates, edits, RSVPs and removes events", () => {
    let document = apply(
      utils.createDocument(),
      actions.addMember({
        id: "u1",
        name: "Ada",
        role: "OWNER",
        avatarColor: null,
        joinedAt: at,
      }),
      actions.addMember({
        id: "u2",
        name: "Grace",
        role: "MEMBER",
        avatarColor: null,
        joinedAt: at,
      }),
      actions.createEvent(baseEvent),
    );
    expect(document.state.global.events[0]).toMatchObject({
      title: "Sync",
      status: "PLANNED",
      attendees: [{ id: "u1", name: "Ada", response: null }],
    });
    document = apply(
      document,
      actions.updateEvent({
        id: "evt-1",
        title: "Planning",
        attendees: [{ id: "u2", name: "Grace", response: null }],
        updatedAt: at,
        allowOverlap: false,
      }),
    );
    expect(document.state.global.events[0].title).toBe("Planning");
    expect(document.state.global.events[0].attendees.map((a) => a.id)).toEqual([
      "u2",
    ]);
    document = apply(
      document,
      actions.rsvp({
        id: "evt-1",
        attendeeId: "u2",
        response: "YES",
        updatedAt: at,
      }),
    );
    expect(document.state.global.events[0].attendees[0].response).toBe("YES");
    document = apply(
      document,
      actions.setEventStatus({
        id: "evt-1",
        status: "CANCELLED",
        updatedAt: at,
      }),
    );
    expect(document.state.global.events[0].status).toBe("CANCELLED");
    document = apply(document, actions.removeEvent({ id: "evt-1" }));
    expect(document.state.global.events).toEqual([]);
  });

  it("covers event conflicts, reminders, attendee limits and missing-event paths", () => {
    let document = apply(
      utils.createDocument(),
      actions.addMember({
        id: "u1",
        name: "Ada",
        role: "OWNER",
        avatarColor: null,
        joinedAt: at,
      }),
      actions.addMember({
        id: "u2",
        name: "Grace",
        role: "MEMBER",
        avatarColor: null,
        joinedAt: at,
      }),
      actions.createEvent(baseEvent),
      actions.createEvent({
        ...baseEvent,
        id: "evt-2",
        title: "Overlap",
        startAt: "2027-01-02T10:30:00.000Z",
        endAt: "2027-01-02T11:30:00.000Z",
      }),
    );
    expect(document.operations.global.at(-1)?.error).toBe(
      "Another event already uses this time.",
    );
    document = apply(
      document,
      actions.createEvent({
        ...baseEvent,
        id: "evt-2",
        title: "Other",
        startAt: "2027-01-02T11:30:00.000Z",
        endAt: "2027-01-02T12:30:00.000Z",
        description: " notes ",
        location: " Room ",
        timezone: " ",
        recurrence: null,
        roomId: "room-1",
        allowOverlap: true,
        attendees: [
          { id: "u1", name: "Ada" },
          { id: "u1", name: "Ada" },
          { id: "outsider", name: " " },
          { id: "u2", name: "Grace", response: "MAYBE" },
        ],
      }),
    );
    expect(document.state.global.events[1]).toMatchObject({
      title: "Other",
      description: "notes",
      location: "Room",
      recurrence: null,
      roomId: "room-1",
      attendees: [
        { id: "u1", name: "Ada", response: null },
        { id: "u2", name: "Grace", response: "MAYBE" },
      ],
    });
    document = apply(
      document,
      actions.updateEvent({
        id: "evt-2",
        title: " ",
        description: " ",
        location: "",
        timezone: " ",
        roomId: " ",
        startAt: "2027-01-04T10:00:00.000Z",
        endAt: "2027-01-04T11:00:00.000Z",
        allDay: true,
        recurrence: null,
        updatedAt: at,
        allowOverlap: false,
        attendees: [{ id: "u2", name: "Grace", response: "NO" }],
      }),
    );
    expect(document.state.global.events[1]).toMatchObject({
      title: "Untitled",
      description: null,
      location: null,
      timezone: "UTC",
      roomId: " ",
      allDay: true,
      recurrence: null,
      attendees: [{ id: "u2", response: "NO" }],
    });
    document = apply(
      document,
      actions.updateEvent({
        id: "evt-2",
        startAt: "2027-01-04T12:00:00.000Z",
        endAt: "2027-01-04T11:00:00.000Z",
        updatedAt: at,
        allowOverlap: false,
      }),
    );
    expect(document.operations.global.at(-1)?.error).toBe(
      "An event needs a valid date range.",
    );
    document = apply(
      document,
      actions.setReminder({
        eventId: "evt-2",
        minutesBefore: 15,
        updatedAt: at,
      }),
    );
    expect(document.state.global.events[1].reminders).toEqual([
      { id: "default", minutesBefore: 15 },
    ]);
    document = apply(
      document,
      actions.setReminder({
        eventId: "evt-2",
        minutesBefore: -1,
        updatedAt: at,
      }),
    );
    expect(document.operations.global.at(-1)?.error).toBe(
      "Reminders are between 0 and 10,080 minutes before.",
    );
    document = apply(
      document,
      actions.rsvp({
        id: "evt-2",
        attendeeId: "u1",
        response: "YES",
        updatedAt: at,
      }),
    );
    expect(document.state.global.events[1].attendees.map((a) => a.id)).toEqual([
      "u2",
      "u1",
    ]);
    document = apply(document, actions.removeEvent({ id: "evt-1" }));
    document = apply(
      document,
      actions.createEvent({
        ...baseEvent,
        id: "evt-invalid",
        startAt: "2027-01-03T10:00:00.000Z",
        endAt: "2027-01-03T09:00:00.000Z",
        allowOverlap: true,
      }),
    );
    expect(document.operations.global.at(-1)?.error).toBe(
      "An event needs a valid date range.",
    );
    document = apply(
      document,
      actions.updateEvent({ id: "evt-1", updatedAt: at, allowOverlap: false }),
    );
    expect(document.operations.global.at(-1)?.error).toBe(
      "No event has id evt-1.",
    );
    document = apply(
      document,
      actions.setEventStatus({ id: "evt-1", status: "PLANNED", updatedAt: at }),
    );
    expect(document.operations.global.at(-1)?.error).toBe(
      "No event has id evt-1.",
    );
    document = apply(
      document,
      actions.rsvp({
        id: "evt-1",
        attendeeId: "u1",
        response: "YES",
        updatedAt: at,
      }),
    );
    expect(document.operations.global.at(-1)?.error).toBe(
      "No event has id evt-1.",
    );
    document = apply(
      document,
      actions.rsvp({
        id: "evt-2",
        attendeeId: "missing",
        response: "YES",
        updatedAt: at,
      }),
    );
    expect(document.operations.global.at(-1)?.error).toBe(
      "No member has id missing.",
    );
    document = apply(
      document,
      actions.setReminder({
        eventId: "evt-1",
        minutesBefore: 5,
        updatedAt: at,
      }),
    );
    expect(document.operations.global.at(-1)?.error).toBe(
      "No event has id evt-1.",
    );
    document = apply(document, actions.removeEvent({ id: "evt-1" }));
    expect(document.operations.global.at(-1)?.error).toBe(
      "No event has id evt-1.",
    );
    document = apply(
      document,
      actions.createEvent({
        ...baseEvent,
        id: "evt-free",
        title: "Free",
        startAt: "2027-01-01T00:00:00.000Z",
        endAt: "2027-01-01T01:00:00.000Z",
        allowOverlap: false,
      }),
    );
    document = apply(
      document,
      actions.updateEvent({
        id: "evt-2",
        startAt: "2027-01-01T00:00:00.000Z",
        endAt: "2027-01-01T01:00:00.000Z",
        updatedAt: at,
        allowOverlap: false,
      }),
    );
    expect(document.operations.global.at(-1)?.error).toBe(
      "Another event already uses this time.",
    );
    document = apply(
      document,
      actions.createEvent({
        ...baseEvent,
        id: "evt-3",
        title: " ",
        startAt: "2027-01-03T10:00:00.000Z",
        endAt: "2027-01-03T11:00:00.000Z",
        allowOverlap: true,
        attendees: [
          { id: "u1", name: "Ada" },
          { id: "u1", name: "Ada" },
        ],
      }),
    );
    expect(
      document.state.global.events.some((event) => event.title === "Untitled"),
    ).toBe(true);
    let manyDocument = utils.createDocument();
    for (let index = 0; index < 51; index += 1) {
      manyDocument = apply(
        manyDocument,
        actions.addMember({
          id: `extra-${index}`,
          name: `Extra ${index}`,
          role: "MEMBER",
          avatarColor: null,
          joinedAt: at,
        }),
      );
    }
    manyDocument = apply(
      manyDocument,
      actions.createEvent({
        ...baseEvent,
        id: "evt-4",
        title: "Many",
        startAt: "2027-01-05T10:00:00.000Z",
        endAt: "2027-01-05T11:00:00.000Z",
        allowOverlap: false,
        attendees: manyAttendees.slice(0, 51),
      }),
    );
    expect(manyDocument.operations.global.at(-1)?.error).toBe(
      "At most 50 attendees fit in an event.",
    );
  });

  it("validates availability rules and removes them", () => {
    let document = apply(
      utils.createDocument(),
      actions.addAvailability({
        id: "a1",
        weekday: "MONDAY",
        startMinutes: 540,
        endMinutes: 1020,
        kind: "WORK",
      }),
    );
    expect(document.state.global.availability).toEqual([
      {
        id: "a1",
        weekday: "MONDAY",
        startMinutes: 540,
        endMinutes: 1020,
        kind: "WORK",
      },
    ]);
    document = apply(
      document,
      actions.addAvailability({
        id: "a1",
        weekday: "MONDAY",
        startMinutes: 540,
        endMinutes: 1020,
        kind: "WORK",
      }),
    );
    expect(document.operations.global.at(-1)?.error).toBe(
      "Availability a1 already exists.",
    );
    document = apply(
      document,
      actions.addAvailability({
        id: "a2",
        weekday: "MONDAY",
        startMinutes: 600,
        endMinutes: 600,
        kind: "WORK",
      }),
    );
    expect(document.operations.global.at(-1)?.error).toBe(
      "Availability needs a time range within a day.",
    );
    document = apply(document, actions.removeAvailability({ id: "a1" }));
    expect(document.state.global.availability).toEqual([]);
    document = apply(document, actions.removeAvailability({ id: "a1" }));
    expect(document.operations.global.at(-1)?.error).toBe(
      "No availability has id a1.",
    );
  });

  it("validates member roles and removes attendees of removed members", () => {
    let document = apply(
      utils.createDocument(),
      actions.addMember({
        id: "u1",
        name: "Ada",
        role: "OWNER",
        avatarColor: null,
        joinedAt: at,
      }),
    );
    document = apply(
      document,
      actions.addMember({
        id: "u1",
        name: "Ada",
        role: "MEMBER",
        avatarColor: null,
        joinedAt: at,
      }),
    );
    expect(document.operations.global.at(-1)?.error).toBe(
      "Member u1 already exists.",
    );
    document = apply(
      document,
      actions.addMember({
        id: "u2",
        name: " ",
        role: "MEMBER",
        avatarColor: " #fff ",
        joinedAt: at,
      }),
    );
    expect(document.operations.global.at(-1)?.error).toBe(
      "A member needs a name.",
    );
    document = apply(
      document,
      actions.addMember({
        id: "u2",
        name: " Grace ",
        role: "MEMBER",
        avatarColor: " #fff ",
        joinedAt: at,
      }),
    );
    expect(document.state.global.members[1]).toMatchObject({
      name: "Grace",
      avatarColor: "#fff",
    });
    document = apply(
      document,
      actions.setMemberRole({ id: "missing", role: "ADMIN" }),
    );
    expect(document.operations.global.at(-1)?.error).toBe(
      "No member has id missing.",
    );
    document = apply(
      document,
      actions.setMemberRole({ id: "u1", role: "MEMBER" }),
    );
    expect(document.operations.global.at(-1)?.error).toBe(
      "The calendar needs an owner.",
    );
    document = apply(
      document,
      actions.setMemberRole({ id: "u2", role: "OWNER" }),
    );
    document = apply(document, actions.removeMember({ id: "missing" }));
    expect(document.operations.global.at(-1)?.error).toBe(
      "No member has id missing.",
    );
    document = apply(document, actions.removeMember({ id: "u1" }));
    expect(document.state.global.members).toHaveLength(1);
    expect(document.state.global.members[0].role).toBe("OWNER");
    document = apply(document, actions.removeMember({ id: "u2" }));
    expect(document.state.global.members).toEqual([]);
    document = apply(
      document,
      actions.addMember({
        id: "u3",
        name: " Lin ",
        role: "MEMBER",
        avatarColor: null,
        joinedAt: at,
      }),
    );
    document = apply(
      document,
      actions.createEvent({
        ...baseEvent,
        attendees: [
          { id: "u3", name: "Lin" },
          { id: "u3", name: "Lin" },
        ],
      }),
    );
    document = apply(document, actions.removeMember({ id: "u3" }));
    expect(document.state.global.events[0].attendees).toEqual([]);
  });

  it("keeps missing fields unchanged on update and adds a member with RSVP", () => {
    let document = apply(
      utils.createDocument(),
      actions.addMember({
        id: "u1",
        name: "Ada",
        role: "OWNER",
        avatarColor: null,
        joinedAt: at,
      }),
      actions.createEvent(baseEvent),
    );
    document = apply(
      document,
      actions.updateEvent({ id: "evt-1", updatedAt: at, allowOverlap: false }),
    );
    expect(document.state.global.events[0]).toMatchObject({
      title: "Sync",
      description: null,
      location: null,
      roomId: null,
      allDay: false,
    });
    document = apply(
      document,
      actions.addMember({
        id: "u2",
        name: "Grace",
        role: "MEMBER",
        avatarColor: null,
        joinedAt: at,
      }),
    );
    document = apply(
      document,
      actions.rsvp({
        id: "evt-1",
        attendeeId: "u2",
        response: "YES",
        updatedAt: at,
      }),
    );
    expect(
      document.state.global.events[0].attendees.map((attendee) => [
        attendee.id,
        attendee.response,
      ]),
    ).toEqual([
      ["u1", null],
      ["u2", "YES"],
    ]);
  });

  it("refuses a duplicate event or missing title", () => {
    let document = apply(
      utils.createDocument(),
      actions.createEvent(baseEvent),
    );
    document = apply(document, actions.createEvent(baseEvent));
    expect(document.operations.global.at(-1)?.error).toBe(
      "Event evt-1 already exists.",
    );
    document = apply(
      document,
      actions.createEvent({ ...baseEvent, id: "evt-2", title: " " }),
    );
    expect(document.operations.global.at(-1)?.error).toBe(
      "An event needs a title.",
    );
  });

  it("invites people by email and hands the invitation over when they join", () => {
    let document = apply(
      utils.createDocument(),
      actions.addMember({ id: "u1", name: "Ada", role: "OWNER", joinedAt: at }),
      actions.createEvent({
        ...baseEvent,
        attendees: [
          { id: "u1", name: "Ada" },
          { id: "any", name: "", email: " Lin@Example.com " },
          { id: "again", name: "Lin", email: "lin@example.com" },
          { id: "bad", name: "Bad", email: "not-an-email" },
        ],
      }),
    );
    expect(document.state.global.events[0].attendees).toEqual([
      { id: "u1", name: "Ada", email: null, response: null },
      {
        id: "mailto:lin@example.com",
        name: "lin@example.com",
        email: "lin@example.com",
        response: null,
      },
    ]);
    document = apply(
      document,
      actions.addMember({
        id: "u2",
        name: "Lin",
        email: "LIN@example.com",
        role: "MEMBER",
        joinedAt: at,
      }),
    );
    expect(document.state.global.events[0].attendees[1]).toEqual({
      id: "u2",
      name: "Lin",
      email: "lin@example.com",
      response: null,
    });
  });

  it("updates a member's profile on their events", () => {
    let document = apply(
      utils.createDocument(),
      actions.addMember({ id: "u1", name: "Ada", role: "OWNER", joinedAt: at }),
      actions.createEvent({
        ...baseEvent,
        attendees: [
          { id: "u1", name: "Ada" },
          { id: "x", name: "Ada", email: "ada@example.com" },
        ],
      }),
      actions.updateMember({
        id: "u1",
        name: " Ada L. ",
        email: "ada@example.com",
        avatarColor: " teal ",
      }),
    );
    expect(document.state.global.members[0]).toMatchObject({
      name: "Ada L.",
      email: "ada@example.com",
      avatarColor: "teal",
    });
    expect(document.state.global.events[0].attendees).toEqual([
      { id: "u1", name: "Ada L.", email: "ada@example.com", response: null },
    ]);
    document = apply(
      document,
      actions.updateMember({ id: "u1", email: null, avatarColor: null }),
    );
    expect(document.state.global.members[0]).toMatchObject({
      name: "Ada L.",
      email: null,
      avatarColor: null,
    });
    document = apply(document, actions.updateMember({ id: "u1" }));
    expect(document.state.global.members[0].name).toBe("Ada L.");
    document = apply(document, actions.updateMember({ id: "u1", name: " " }));
    expect(document.operations.global.at(-1)?.error).toBe(
      "A member needs a name.",
    );
    document = apply(document, actions.updateMember({ id: "u9", name: "X" }));
    expect(document.operations.global.at(-1)?.error).toBe(
      "No member has id u9.",
    );
  });

  it("keeps the remaining owner when one of two owners leaves", () => {
    const document = apply(
      utils.createDocument(),
      actions.addMember({ id: "u1", name: "Ada", role: "OWNER", joinedAt: at }),
      actions.addMember({
        id: "u2",
        name: "Grace",
        role: "MEMBER",
        joinedAt: at,
      }),
      actions.addMember({ id: "u3", name: "Lin", role: "OWNER", joinedAt: at }),
      actions.removeMember({ id: "u1" }),
    );
    expect(document.state.global.members.map((member) => member.role)).toEqual([
      "MEMBER",
      "OWNER",
    ]);
  });

  it("stores a call link, a colour and a repeat rule", () => {
    const link = "https://meet.google.com/abc-defg-hij";
    let document = apply(
      utils.createDocument(),
      actions.createEvent({
        ...baseEvent,
        conference: "LINK",
        conferenceUrl: link,
        color: "leaf",
        recurrence: "WEEKLY",
        recurrenceUntil: "2027-03-01T00:00:00.000Z",
      }),
    );
    expect(document.state.global.events[0]).toMatchObject({
      conference: "LINK",
      conferenceUrl: link,
      color: "leaf",
      recurrence: "WEEKLY",
      recurrenceUntil: "2027-03-01T00:00:00.000Z",
    });
    document = apply(
      document,
      actions.updateEvent({
        id: "evt-1",
        conferenceUrl: "javascript:alert(1)",
        updatedAt: at,
        allowOverlap: true,
      }),
    );
    expect(document.operations.global.at(-1)?.error).toBe(
      "A video call link must start with https://.",
    );
    document = apply(
      document,
      actions.updateEvent({
        id: "evt-1",
        conferenceUrl: null,
        updatedAt: at,
        allowOverlap: true,
      }),
    );
    expect(document.operations.global.at(-1)?.error).toBe(
      "Add the link of the video call.",
    );
    document = apply(
      document,
      actions.updateEvent({
        id: "evt-1",
        recurrence: "DAILY",
        recurrenceUntil: null,
        updatedAt: at,
        allowOverlap: true,
      }),
    );
    expect(document.state.global.events[0]).toMatchObject({
      recurrence: "DAILY",
      recurrenceUntil: null,
    });
    document = apply(
      document,
      actions.updateEvent({
        id: "evt-1",
        conference: "ROOM",
        color: null,
        recurrence: null,
        updatedAt: at,
        allowOverlap: true,
      }),
    );
    expect(document.state.global.events[0]).toMatchObject({
      conference: "ROOM",
      conferenceUrl: null,
      color: null,
      recurrence: null,
    });
    document = apply(
      document,
      actions.createEvent({
        ...baseEvent,
        id: "evt-2",
        conference: "LINK",
        allowOverlap: true,
      }),
    );
    expect(document.operations.global.at(-1)?.error).toBe(
      "Add the link of the video call.",
    );
    document = apply(
      document,
      actions.createEvent({
        ...baseEvent,
        id: "evt-2",
        conferenceUrl: "http://insecure.example",
        allowOverlap: true,
      }),
    );
    expect(document.operations.global.at(-1)?.error).toBe(
      "A video call link must start with https://.",
    );
    document = apply(
      document,
      actions.createEvent({
        ...baseEvent,
        id: "evt-2",
        recurrence: "MONTHLY",
        allowOverlap: true,
      }),
    );
    expect(document.state.global.events[1]).toMatchObject({
      conference: "ROOM",
      recurrence: "MONTHLY",
      recurrenceUntil: null,
    });
  });

  it("removes a reminder", () => {
    const document = apply(
      utils.createDocument(),
      actions.createEvent(baseEvent),
      actions.setReminder({
        eventId: "evt-1",
        minutesBefore: 10,
        updatedAt: at,
      }),
      actions.setReminder({
        eventId: "evt-1",
        minutesBefore: null,
        updatedAt: at,
      }),
    );
    expect(document.state.global.events[0].reminders).toEqual([]);
  });
});
