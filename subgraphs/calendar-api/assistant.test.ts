/** What bots of other apps can read and change, through the API's own schema. */
import type { Context } from "@powerhousedao/reactor-api";
import {
  compileSubgraph,
  createSubgraphEntryBuilders,
  projectSubgraphGraphQL,
} from "document-model";
import {
  buildASTSchema,
  type DocumentNode,
  graphql,
  type GraphQLResolveInfo,
} from "graphql";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Calendar } from "../../document-models/calendar/index.js";
import { MeetingRoom } from "../../document-models/meeting-room/index.js";
import { entriesBetween } from "../../editors/calendar/lib/schedule.js";
import type { CalendarEvent } from "../../editors/calendar/lib/api.js";
import { storedId } from "../../lib/address.js";
import { calendarAssistant } from "./assistant.js";
import type { ChangeContext } from "./assistant-changes.js";
import { CalendarApiSubgraph } from "./index.js";

const wallet = (digit: string) => `0x${digit.repeat(40)}`;
const OLA = wallet("a");
const MEL = wallet("c");
const GIL = wallet("d");
/** Can open the drive, but never joined the calendar. */
const NEO = wallet("e");
const CHAT: Record<string, string> = {
  [OLA]: "ola",
  [MEL]: "Mel",
  [GIL]: "Gil",
  [NEO]: "Neo",
};
/** A Monday, 10:30 in Berlin. */
const NOW = Date.parse("2027-03-22T09:30:00.000Z");
const ZONE = "Europe/Berlin";

const compiled = compileSubgraph<
  CalendarApiSubgraph,
  Context,
  GraphQLResolveInfo
>({
  name: "calendar-api",
  entries: CalendarApiSubgraph.getSchema(createSubgraphEntryBuilders()),
});
const schema = buildASTSchema(
  projectSubgraphGraphQL(compiled.definition!) as unknown as DocumentNode,
);

type AnyDocument = ReturnType<
  typeof Calendar.utils.createDocument | typeof MeetingRoom.utils.createDocument
>;
type EventInput = Parameters<typeof Calendar.actions.createEvent>[0];

type Answer = {
  timeZone: string;
  meetings: Array<Record<string, string> & { guestsFromOutside?: number }>;
  freeForAll: unknown;
};

/** A Switchboard with one calendar, asked by GraphQL as Power Chat does. */
function setUp() {
  const docs = new Map<string, AnyDocument>();
  const change = (id: string, actions: readonly unknown[]) => {
    let document = docs.get(id)!;
    const outcomes: Array<{ kind: string; message?: string }> = [];
    for (const action of actions) {
      document = Calendar.utils.isDocumentOfType(document)
        ? Calendar.reducer(document, action as never)
        : MeetingRoom.reducer(document, action as never);
      const error = document.operations.global.at(-1)?.error;
      outcomes.push(
        error ? { kind: "reducer-error", message: error } : { kind: "applied" },
      );
    }
    docs.set(id, document);
    return outcomes;
  };
  const calendar = Calendar.utils.createDocument();
  calendar.header.id = "cal-1";
  docs.set("cal-1", calendar);
  const joinedAt = "2027-01-01T00:00:00.000Z";
  change("cal-1", [
    Calendar.actions.setCalendar({
      name: "Team",
      timezone: ZONE,
      defaultDurationMinutes: 45,
    }),
    ...(
      [
        [OLA, "Ola Nordmann", "OWNER"],
        [MEL, "Mel", "MEMBER"],
        [GIL, "Gil", "GUEST"],
      ] as const
    ).map(([id, name, role]) =>
      Calendar.actions.addMember({
        ...{ id: storedId(id), name, role, joinedAt },
        email: `${name.split(" ")[0].toLowerCase()}@team.example`,
      }),
    ),
    ...(["MONDAY", "TUESDAY"] as const).map((weekday) =>
      Calendar.actions.addAvailability({
        ...{ id: weekday, weekday, kind: "WORK" },
        ...{ startMinutes: 540, endMinutes: 1020 },
      }),
    ),
  ]);

  const world = {
    readers: new Set([OLA, MEL, GIL, NEO]),
    failRooms: false,
    sent: [] as string[],
  };
  const clients = {
    read: {
      find: () => Promise.resolve({ results: [docs.get("cal-1")] }),
      get: (id: string) => Promise.resolve(docs.get(id)),
      getIncomingRelationshipEdges: () =>
        Promise.resolve({ results: [{ sourceId: "drive-1" }] }),
    },
    write: {
      create: (document: AnyDocument) => {
        if (world.failRooms) return Promise.reject(new Error("no disk"));
        document.header.id = `room-${docs.size}`;
        docs.set(document.header.id, document);
        return Promise.resolve({
          documentId: document.header.id,
          readable: Promise.resolve({ job: {} }),
        });
      },
      execute: (id: string, _branch: string, actions: unknown[]) =>
        Promise.resolve({
          readable: Promise.resolve({
            job: { result: { actions: change(id, actions) } },
          }),
        }),
    },
  };
  const subgraph = Object.create(
    CalendarApiSubgraph.prototype,
  ) as CalendarApiSubgraph;
  const mayOpen = (id: string, request: Context) =>
    world.readers.has(request.user?.address ?? "")
      ? Promise.resolve({ isResolved: true, canonicalId: () => id })
      : Promise.reject(new Error("Forbidden"));
  for (const [key, value] of Object.entries({
    // Nobody here may write to the drive: the server does it for members.
    authorizationService: {
      config: { policy: "DOCUMENT_PERMISSIONS" },
      canWrite: () => Promise.resolve(false),
    },
    resolveCanonicalDocumentId: (id: string) => Promise.resolve(id),
    assertCanRead: mayOpen,
  }))
    Object.defineProperty(subgraph, key, { value });

  const as =
    (address: string) =>
    async (
      name: string | null,
      source: string,
      variableValues?: Record<string, unknown>,
    ) => {
      expect(name).toBe("calendar-api");
      world.sent.push(source);
      const { data, errors } = await graphql({
        schema,
        source,
        variableValues,
        contextValue: { user: { address }, clients },
        fieldResolver: (
          parent: unknown,
          args: unknown,
          request: unknown,
          info,
        ) => {
          const kind = info.parentType.name.toLowerCase();
          const bound = [...compiled.bindings.values()].find(
            (one) =>
              one.kind === kind &&
              "fieldName" in one &&
              one.fieldName === info.fieldName,
          );
          return bound && "resolve" in bound && kind !== "subscription"
            ? (bound.resolve as (given: object) => unknown)({
                ...{ parent, args, request, info, subgraph },
              })
            : (parent as Record<string, unknown>)[info.fieldName];
        },
      });
      if (errors?.[0]) throw new Error(errors[0].message);
      return data!;
    };

  /** A question to the bot of the first of these people; all of them read the answer. */
  const ctx = (readers = [OLA], decided = readers[0]): ChangeContext => ({
    ...{ driveId: "drive-1", readers, now: NOW, changeId: "change-1" },
    ask: as(readers[0]),
    change: as(readers[0]),
    names: (addresses) =>
      Promise.resolve(
        new Map(
          addresses.flatMap((one) =>
            readers.includes(one) || one === MEL || one === GIL || one === OLA
              ? [[one, CHAT[one]] as const]
              : [],
          ),
        ),
      ),
    by: {
      ...{ bot: "Powpow", owner: CHAT[readers[0]] },
      ...{ asker: CHAT[decided], decided: CHAT[decided] },
    },
  });
  const assistant = calendarAssistant();
  const kind = (name: string) =>
    assistant.changes.find((one) => one.name === name)!;
  return {
    world,
    as,
    ctx,
    docs,
    kind,
    change: (actions: unknown[]) => change("cal-1", actions),
    events: () =>
      (docs.get("cal-1") as ReturnType<typeof Calendar.utils.createDocument>)
        .state.global.events,
    add: (event: Partial<EventInput> & { id: string }) => {
      const [outcome] = change("cal-1", [
        Calendar.actions.createEvent({
          title: event.id,
          startAt: "2027-03-23T09:00:00.000Z",
          endAt: "2027-03-23T10:00:00.000Z",
          allDay: false,
          timezone: ZONE,
          createdBy: storedId(OLA),
          conference: "NONE",
          attendees: [
            { id: storedId(OLA), name: "Ola Nordmann", response: "YES" },
          ],
          updatedAt: "2027-03-20T10:00:00.000Z",
          allowOverlap: true,
          ...event,
        }),
      ]);
      expect(outcome).toEqual({ kind: "applied" });
    },
    read: async (name: string, args = {}, readers?: string[]) => {
      const tool = assistant.tools.find((one) => one.name === name)!;
      const { text } = await tool.run(args, ctx(readers));
      return JSON.parse(text) as Answer;
    },
    plan: (name: string, args: object, readers?: string[]) =>
      kind(name).plan(args as Record<string, unknown>, ctx(readers)),
    /** Proposes it, and lets one of the readers say yes. */
    done: async (
      name: string,
      args: object,
      readers = [OLA],
      decided = readers[0],
    ) => {
      const { todo } = await kind(name).plan(
        args as Record<string, unknown>,
        ctx(readers),
      );
      return (await kind(name).run(todo, ctx(readers, decided))).text;
    },
    run: (name: string, todo: unknown, given = ctx()) =>
      kind(name).run(todo, given),
  };
}
const after = (plan: { lines: Array<{ label: string; after: string }> }) =>
  Object.fromEntries(plan.lines.map((line) => [line.label, line.after]));

const STANDUP = {
  ...{ title: "Standup", day: "2027-03-23", start: "10:00", minutes: 30 },
  people: ["Mel"],
};

beforeEach(() => {
  vi.stubEnv("LIVEKIT_URL", "wss://calls.example");
  vi.stubEnv("LIVEKIT_API_KEY", "key");
  vi.stubEnv("LIVEKIT_API_SECRET", "secret");
});
afterEach(() => vi.unstubAllEnvs());

describe("the offer", () => {
  it("has the shape that Power Chat takes", () => {
    const offer = calendarAssistant();
    // The id of the drive app, and with tools of its own it can be connected.
    expect(offer.editors).toEqual(["calendar"]);
    const names = [...offer.tools, ...offer.changes].map(({ name }) => name);
    expect(new Set(names).size).toBe(names.length);
    for (const { label, about, careful } of offer.changes) {
      expect(label.length).toBeLessThanOrEqual(60);
      expect(about.length).toBeLessThanOrEqual(200);
      expect(typeof careful).toBe("boolean");
    }
    expect(offer.instructions.length).toBeLessThan(2_600);
  });

  it("gives no document to an AI as it is stored", async () => {
    expect(await calendarAssistant().clean()).toEqual([]);
  });
});

describe("reading", () => {
  it("counts a repeating meeting as the app does, at the same time after clocks change", async () => {
    const { add, read, events } = setUp();
    // 10:00 in Berlin, in winter and, from 28 March, in summer.
    add({
      id: "weekly",
      startAt: "2027-03-01T09:00:00.000Z",
      endAt: "2027-03-01T09:30:00.000Z",
      recurrence: "WEEKLY",
      recurrenceUntil: "2027-04-05T21:59:59.000Z",
    });
    const { meetings, timeZone } = await read("listMeetings", {
      from: "2027-03-22",
      until: "2027-04-30",
    });
    expect(timeZone).toBe(ZONE);
    expect(meetings.map((one) => [one.day, one.start])).toEqual([
      ["Monday 2027-03-22", "10:00"],
      ["Monday 2027-03-29", "10:00"],
      ["Monday 2027-04-05", "10:00"],
    ]);
    const shown = entriesBetween(
      events() as unknown as CalendarEvent[],
      new Date("2027-03-21T23:00:00.000Z"),
      new Date("2027-04-30T22:00:00.000Z"),
    );
    expect(shown).toHaveLength(meetings.length);
  });

  it("goes by the days of the calendar's zone, and a whole day is that date", async () => {
    const { add, read } = setUp();
    add({
      id: "Late",
      startAt: "2027-03-22T22:30:00.000Z",
      endAt: "2027-03-22T23:30:00.000Z",
    });
    add({
      id: "Early",
      startAt: "2027-03-22T23:30:00.000Z",
      endAt: "2027-03-22T23:45:00.000Z",
    });
    add({
      id: "Holiday",
      allDay: true,
      startAt: "2027-03-23T00:00:00.000Z",
      endAt: "2027-03-25T00:00:00.000Z",
    });
    const titles = async (period: string) =>
      (await read("listMeetings", { period })).meetings.map(
        ({ title }) => title,
      );
    expect(await titles("today")).toEqual(["Late"]);
    expect(await titles("tomorrow")).toEqual(["Late", "Holiday", "Early"]);
    const { meetings } = await read("listMeetings", { from: "2027-03-24" });
    expect(meetings).toMatchObject([
      {
        ...{ title: "Holiday", allDay: true },
        ...{ day: "Tuesday 2027-03-23", lastDay: "Wednesday 2027-03-24" },
      },
    ]);
  });

  it("keeps addresses, links and rooms out, wherever they stand", async () => {
    const { add, read, plan } = setUp();
    add({
      id: "secret",
      title: "Call with bo@client.example",
      location: "https://zoom.us/j/99?pwd=abc",
      description:
        "Dial +49 30 1234 5678, Passcode: 443 221 or zoom.us/j/99?pwd=abc, ask cy@client.example",
      conference: "LINK",
      conferenceUrl: "https://meet.example/xyz-secret",
      roomId: "room-secret",
      attendees: [
        { id: storedId(OLA), name: "ola@team.example", response: "YES" },
        {
          id: "mailto:bo@client.example",
          name: "bo@client.example",
          email: "bo@client.example",
        },
      ],
    });
    const meeting = (await read("listMeetings")).meetings[0];
    expect(meeting).toMatchObject({ people: ["ola (coming)"] });
    expect(meeting.guestsFromOutside).toBe(1);
    const { ref } = meeting;
    const said = JSON.stringify([
      meeting,
      ...(await Promise.all([
        read("getMeeting", { meeting: ref }),
        read("calendarInfo"),
        read("changedMeetings"),
        read("freeTimes"),
        plan("changeMeeting", { meeting: ref, day: "2027-03-24" }),
        plan("changeMeeting", { meeting: ref, add_people: ["Mel"] }),
        plan("cancelMeeting", { meeting: ref }),
      ])),
    ]);
    expect(said).toContain("left out");
    for (const secret of [
      ...["example", "zoom", "pwd", "xyz", "room-secret", "443", "221"],
      ...["1234", "0xa", "0xA", "@"],
    ])
      expect(said).not.toContain(secret);
  });

  it("lets the Switchboard decide whether the owner may look at all", async () => {
    const { read, world } = setUp();
    world.readers.delete(OLA);
    await expect(read("listMeetings")).rejects.toThrow("Forbidden");
  });

  it("finds when everybody is free, within the working hours of the calendar", async () => {
    const { add, read } = setUp();
    const mel = { id: storedId(MEL), name: "Mel" };
    add({
      id: "Busy",
      startAt: "2027-03-23T09:00:00.000Z",
      endAt: "2027-03-23T10:00:00.000Z",
      attendees: [mel],
    });
    add({
      id: "Declined",
      startAt: "2027-03-23T12:00:00.000Z",
      endAt: "2027-03-23T13:00:00.000Z",
      attendees: [{ ...mel, response: "NO" }],
    });
    // In summer time already, on the Tuesday a week later.
    add({
      id: "Summer",
      startAt: "2027-03-30T08:00:00.000Z",
      endAt: "2027-03-30T14:30:00.000Z",
      attendees: [mel],
    });
    const found = await read("freeTimes", {
      ...{ from: "2027-03-22", until: "2027-03-30" },
      ...{ people: ["Mel"], minutes: 60 },
    });
    expect(found.freeForAll).toEqual([
      { day: "Monday 2027-03-22", free: ["10:30–17:00"] },
      { day: "Tuesday 2027-03-23", free: ["09:00–10:00", "11:00–17:00"] },
      { day: "Monday 2027-03-29", free: ["09:00–17:00"] },
      { day: "Tuesday 2027-03-30", free: ["09:00–10:00"] },
    ]);
  });
});

describe("adding a meeting", () => {
  it("stores what the app's own form would", async () => {
    const mine = setUp();
    const said = await mine.done("addMeeting", STANDUP);
    const app = setUp();
    await app.as(OLA)(
      "calendar-api",
      `mutation {
        calendarCreateEvent(driveId: "drive-1", id: "evt-app", title: "Standup", allDay: false,
          startAt: "2027-03-23T09:00:00.000Z", endAt: "2027-03-23T09:30:00.000Z", timezone: "${ZONE}",
          conference: "ROOM", reminderMinutes: 10, attendeeIds: ["${storedId(OLA)}", "${storedId(MEL)}"]) { name }
      }`,
    );
    const [stored, formed] = [mine, app].map(({ events }) => {
      const { id: _, updatedAt: __, ...event } = events()[0];
      return event;
    });
    expect(stored).toEqual(formed);
    expect(stored.roomId).toBeTruthy();
    expect(said).toBe(
      "“Standup” is in the calendar: Tuesday 23 March 2027, 10:00–10:30 (Europe/Berlin). With Ola Nordmann, Mel. It has its own online room.",
    );
  });

  it("puts nobody down as coming where others are there, too", async () => {
    const { done, events, plan } = setUp();
    const args = { ...STANDUP, people: ["Mel", "ola"] };
    expect(after(await plan("addMeeting", args, [OLA, MEL]))).toMatchObject({
      "Added by": expect.stringContaining(
        "Ola Nordmann, whose bot this is",
      ) as string,
    });
    await done("addMeeting", args, [OLA, MEL], MEL);
    const [{ attendees, createdBy }] = events();
    expect(attendees.map(({ response }) => response)).toEqual([null, null]);
    expect(createdBy).toBe(storedId(OLA));
  });

  it("keeps to the clocks of the calendar when they change", async () => {
    const { done, plan, events } = setUp();
    const night = { ...STANDUP, day: "2027-03-28", minutes: 30 };
    await expect(
      plan("addMeeting", { ...night, start: "02:30" }),
    ).rejects.toThrow("clocks go forward");
    await done("addMeeting", { ...night, start: "03:30" });
    expect(events()[0].startAt).toBe("2027-03-28T01:30:00.000Z");
    // Twice on that night; the first one counts, as in a browser.
    const { todo } = await plan("addMeeting", {
      ...{ ...STANDUP, day: "2027-10-31", start: "02:30" },
    });
    expect(todo).toMatchObject({ startAt: "2027-10-31T00:30:00.000Z" });
  });

  it("repeats up to and with the last day", async () => {
    const { done, read } = setUp();
    await done("addMeeting", {
      ...STANDUP,
      ...{ repeat: "every week", repeat_until: "2027-04-06" },
    });
    const { meetings } = await read("listMeetings", {
      ...{ from: "2027-03-22", until: "2027-05-30" },
    });
    expect(meetings.map(({ day }) => day)).toEqual([
      ...["Tuesday 2027-03-23", "Tuesday 2027-03-30", "Tuesday 2027-04-06"],
    ]);
    expect(meetings[0].repeats).toBe("every week until Tuesday 6 April 2027");
  });

  it("warns of whoever is busy, as the form does", async () => {
    const { add, plan } = setUp();
    const mel = { id: storedId(MEL), name: "Mel" };
    const at = {
      startAt: "2027-03-23T08:30:00.000Z",
      endAt: "2027-03-23T09:15:00.000Z",
    };
    add({ id: "Review", ...at, attendees: [mel] });
    add({ id: "Declined", ...at, attendees: [{ ...mel, response: "NO" }] });
    const said = after(await plan("addMeeting", STANDUP));
    expect(said["Busy then"]).toBe("Mel, 09:30–10:15: Review");
    const later = await plan("addMeeting", { ...STANDUP, start: "10:15" });
    expect(after(later)).not.toHaveProperty("Busy then");
  });

  it("asks for what nobody said, and makes up nobody", async () => {
    const { plan, change } = setUp();
    const team = [OLA, MEL];
    const refused = (args: object, readers = [OLA]) =>
      expect(plan("addMeeting", { ...STANDUP, ...args }, readers)).rejects;
    await refused({ title: " " }).toThrow("no title");
    await refused({ day: undefined }).toThrow("which day");
    await refused({ day: "2027-02-30" }).toThrow("has to be a day");
    await refused({ day: "2027-03-21" }).toThrow("is over");
    await refused({ start: undefined }).toThrow("when it starts");
    await refused({ minutes: undefined }).toThrow("45 minutes are usual");
    await refused({ end: "09:00" }).toThrow("end before it starts");
    await refused({ people: [] }, team).toThrow("who takes part");
    await refused({ people: ["Zoe"] }).toThrow(
      "Nobody called Zoe is a member of this calendar. Its members: Ola Nordmann, Mel, Gil.",
    );
    await refused({ people: ["mel@team.example"] }).toThrow("Only members");
    change([
      Calendar.actions.addMember({
        ...{ id: storedId(wallet("f")), name: "Mel", role: "MEMBER" },
        joinedAt: "2027-01-01T00:00:00.000Z",
      }),
    ]);
    await refused({}).toThrow("Several members are called Mel");
  });

  it("happens once, however often it is run", async () => {
    const { plan, run, events, docs } = setUp();
    const { todo } = await plan("addMeeting", STANDUP);
    await run("addMeeting", todo);
    const { text } = await run("addMeeting", todo);
    expect(text).toContain("is in the calendar already");
    expect(events()).toHaveLength(1);
    expect(docs.size).toBe(2);
  });

  it("leads into the call and to the meeting, and nowhere once it is off", async () => {
    const { ctx, plan, run, events, world } = setUp();
    const add = await plan("addMeeting", STANDUP);
    const { links } = await run("addMeeting", add.todo);
    const [{ id, roomId }] = events();
    expect(roomId).toBeTruthy();
    expect(links).toEqual([
      { label: "Join the call", at: `?meet=${roomId}` },
      { label: "Open the meeting", at: `?event=${id}` },
    ]);
    const off = await plan("cancelMeeting", { meeting: "Standup" });
    expect((await run("cancelMeeting", off.todo)).links).toEqual([]);
    // Without a room there is no call to lead into.
    world.failRooms = true;
    const other = await plan("addMeeting", { ...STANDUP, title: "Review" });
    const got = await run("addMeeting", other.todo, {
      ...ctx(),
      changeId: "change-2",
    });
    expect(got.links.map(({ label }) => label)).toEqual(["Open the meeting"]);
  });

  it("says so when the meeting is there and its room isn't", async () => {
    const { done, world, events } = setUp();
    world.failRooms = true;
    expect(await done("addMeeting", STANDUP)).toContain(
      "Its online room couldn't be made",
    );
    expect(events()).toHaveLength(1);
  });

  it("makes no room where calls aren't set up, as the form", async () => {
    vi.stubEnv("LIVEKIT_URL", "");
    const { done, events, plan } = setUp();
    await done("addMeeting", STANDUP);
    expect(events()[0].conference).toBe("NONE");
    await expect(
      plan("addMeeting", { ...STANDUP, call: "online room" }),
    ).rejects.toThrow("aren't set up");
  });
});

describe("who may", () => {
  it("holds the bot's owner to their role in the calendar", async () => {
    const { plan } = setUp();
    await expect(plan("addMeeting", STANDUP, [GIL])).rejects.toThrow("guest");
    await expect(plan("addMeeting", STANDUP, [NEO])).rejects.toThrow(
      "isn't a member",
    );
  });

  it("holds whoever says yes to theirs, too", async () => {
    const { add, done, events } = setUp();
    add({ id: "Review" });
    for (const [name, args] of [
      ["cancelMeeting", { meeting: "Review" }],
      ["changeMeeting", { meeting: "Review", title: "Mine" }],
    ] as const)
      await expect(done(name, args, [OLA, MEL], MEL)).rejects.toThrow(
        "Mel may not do this",
      );
    for (const who of [GIL, NEO])
      await expect(
        done("addMeeting", STANDUP, [OLA, who], who),
      ).rejects.toThrow("may not do this");
    expect(events()).toMatchObject([{ title: "Review", status: "PLANNED" }]);
    await done("cancelMeeting", { meeting: "Review" }, [OLA, MEL], OLA);
    expect(events()[0].status).toBe("CANCELLED");
  });

  it("tells the chat, by the calendar's roles, who may do a change", async () => {
    const { add, plan, kind, ctx, events } = setUp();
    add({ id: "Review" });
    add({ id: "Mine", createdBy: storedId(MEL) });
    const may = async (name: string, todo: unknown) => {
      const all = [];
      for (const who of [OLA, MEL, GIL, NEO])
        all.push(await kind(name).may(who, todo, ctx([OLA, MEL])));
      return all;
    };
    const { todo: adding } = await plan("addMeeting", STANDUP, [OLA]);
    expect(await may("addMeeting", adding)).toEqual([true, true, false, false]);
    for (const [meeting, mels] of [
      ["Review", false],
      ["Mine", true],
    ] as const) {
      const { todo: change } = await plan("changeMeeting", {
        meeting,
        title: "Other",
      });
      const { todo: cancel } = await plan("cancelMeeting", { meeting });
      expect(await may("changeMeeting", change)).toEqual([
        true,
        mels,
        false,
        false,
      ]);
      expect(await may("cancelMeeting", cancel)).toEqual([
        true,
        mels,
        false,
        false,
      ]);
    }
    const { todo: answer } = await plan(
      "answerInvitation",
      { meeting: "Review", answer: "no" },
      [GIL],
    );
    expect(await may("answerInvitation", answer)).toEqual([
      false,
      false,
      true,
      false,
    ]);
    // It is gone meanwhile: running it says so, better than "you may not".
    expect(await may("changeMeeting", { id: "gone" })).toEqual([
      ...[true, true, false, false],
    ]);
    expect(events()).toHaveLength(2);
  });

  it("takes nobody for somebody else who has the same name", async () => {
    const { add, plan, run, ctx } = setUp();
    add({ id: "Review" });
    const { todo } = await plan("cancelMeeting", { meeting: "Review" });
    const both = ctx([OLA, MEL], MEL);
    both.by.decided = "ola";
    both.names = () =>
      Promise.resolve(
        new Map([
          [OLA, "ola"],
          [MEL, "ola"],
        ]),
      );
    await expect(run("cancelMeeting", todo, both)).rejects.toThrow(
      "may not do this",
    );
  });

  it("answers an invitation only for the bot's owner, alone with their bot", async () => {
    const { add, done, plan, events } = setUp();
    add({ id: "Review" });
    const args = { meeting: "Review", answer: "no" };
    await expect(done("answerInvitation", args, [MEL, OLA])).rejects.toThrow(
      "only for the person it belongs to",
    );
    await expect(plan("answerInvitation", args, [MEL, OLA])).rejects.toThrow();
    expect(await done("answerInvitation", args, [MEL])).toBe(
      "Your answer to “Review” is stored: not coming.",
    );
    expect(
      events()[0].attendees.map(({ id, response }) => [id, response]),
    ).toEqual([
      [storedId(OLA), "YES"],
      [storedId(MEL), "NO"],
    ]);
  });
});

describe("changing and cancelling", () => {
  it("moves a meeting with its length, and keeps guests from outside", async () => {
    const { add, plan, run, events } = setUp();
    add({
      id: "Review",
      attendees: [
        { id: storedId(OLA), name: "Ola", response: "YES" },
        {
          ...{ id: "mailto:bo@client.example", name: "Bo", response: "MAYBE" },
          email: "bo@client.example",
        },
      ],
    });
    const proposed = await plan("changeMeeting", {
      ...{ meeting: "review", day: "2027-03-29", start: "16:00" },
      add_people: ["Mel"],
    });
    expect(proposed.lines[0]).toEqual({
      label: "When",
      before: "Tuesday 23 March 2027, 10:00–11:00 (Europe/Berlin)",
      after: "Monday 29 March 2027, 16:00–17:00 (Europe/Berlin)",
    });
    // It is kept in the chat's database until somebody says yes.
    expect(JSON.stringify(proposed)).not.toContain("client.example");
    await run("changeMeeting", proposed.todo);
    expect(events()[0]).toMatchObject({
      startAt: "2027-03-29T14:00:00.000Z",
      endAt: "2027-03-29T15:00:00.000Z",
      attendees: [
        { id: storedId(OLA), response: "YES" },
        { id: storedId(MEL), response: null },
        { id: "mailto:bo@client.example", response: "MAYBE" },
      ],
    });
  });

  it("moves all dates of a repeating one, right across the change of clocks", async () => {
    const { add, plan, done, read } = setUp();
    add({
      id: "weekly",
      startAt: "2027-03-01T09:00:00.000Z",
      endAt: "2027-03-01T09:30:00.000Z",
      recurrence: "WEEKLY",
    });
    await expect(
      plan("changeMeeting", { meeting: "weekly", day: "2027-03-30" }),
    ).rejects.toThrow("This meeting repeats");
    await expect(
      plan("changeMeeting", {
        ...{ meeting: "weekly", on: "2027-03-24", day: "2027-03-30" },
      }),
    ).rejects.toThrow("isn't on Wednesday 24 March 2027");
    // From a date in winter time to one in summer time.
    const args = { meeting: "weekly", on: "2027-03-22", day: "2027-03-30" };
    expect(after(await plan("changeMeeting", args))).toMatchObject({
      "This date": "Tuesday 30 March 2027, 10:00–10:30 (Europe/Berlin)",
      "All dates": expect.stringContaining(
        "all dates of this meeting",
      ) as string,
    });
    await done("changeMeeting", args);
    const { meetings } = await read("listMeetings", {
      ...{ from: "2027-03-08", until: "2027-04-06" },
    });
    expect(meetings.map((one) => [one.day, one.start])).toEqual(
      [
        "2027-03-09",
        "2027-03-16",
        "2027-03-23",
        "2027-03-30",
        "2027-04-06",
      ].map((day) => [`Tuesday ${day}`, "10:00"]),
    );
  });

  it("does nothing once the meeting is another one, but an answer doesn't matter", async () => {
    const { add, plan, run, change, events } = setUp();
    add({ id: "Review" });
    const { todo, basis } = await plan("cancelMeeting", { meeting: "Review" });
    const updatedAt = "2027-03-22T09:00:00.000Z";
    change([
      Calendar.actions.rsvp({
        ...{ id: "Review", attendeeId: storedId(OLA), response: "MAYBE" },
        updatedAt,
      }),
    ]);
    const again = await plan("cancelMeeting", { meeting: "Review" });
    expect(again.basis).toBe(basis);
    change([
      Calendar.actions.updateEvent({
        ...{ id: "Review", title: "Other", updatedAt, allowOverlap: true },
      }),
    ]);
    await expect(run("cancelMeeting", todo)).rejects.toThrow(
      "different now from when this was proposed",
    );
    expect(events()[0].status).toBe("PLANNED");
  });

  it("only cancels with somebody's yes", () => {
    const careful = calendarAssistant()
      .changes.filter((one) => one.careful)
      .map(({ name }) => name);
    expect(careful).toEqual(["cancelMeeting"]);
  });
});
