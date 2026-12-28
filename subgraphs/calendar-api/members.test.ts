/** Adding and removing members, with the access to the drive that goes with it. */
import type { Context } from "@powerhousedao/reactor-api";
import { compileSubgraph, createSubgraphEntryBuilders } from "document-model";
import type { GraphQLResolveInfo } from "graphql";
import { describe, expect, it } from "vitest";
import { Calendar } from "../../document-models/calendar/index.js";
import { storedId } from "../../lib/address.js";
import { CalendarApiSubgraph } from "./index.js";

const wallet = (digit: string) => storedId(`0x${digit.repeat(40)}`);
const [OLA, ADA, MEL, BEA, ROOT] = ["a", "b", "c", "d", "f"].map(wallet);
const at = "2027-01-02T10:00:00.000Z";
type Level = "READ" | "WRITE" | "ADMIN";
type Role = "OWNER" | "ADMIN" | "MEMBER" | "GUEST";

const { reducer } = Calendar;
type Doc = ReturnType<typeof Calendar.utils.createDocument>;
type Action = Parameters<typeof reducer>[1];

const compiled = compileSubgraph<
  CalendarApiSubgraph,
  Context,
  GraphQLResolveInfo
>({
  name: "calendar-api",
  entries: CalendarApiSubgraph.getSchema(createSubgraphEntryBuilders()),
});

/** A drive with a calendar: Ola owns both, Ada is only the calendar's admin. */
function setUp({
  policy = "DOCUMENT_PERMISSIONS",
  isProtected = true,
  /** What Ada and Mel have on the drive; 1.0.9 gave WRITE. */
  level = "READ" as Level,
  members = [
    [OLA, "Ola", "OWNER"],
    [ADA, "Ada", "ADMIN"],
    [MEL, "Mel", "MEMBER"],
  ] as Array<[string, string, Role]>,
} = {}) {
  const world = { failGrants: false };
  const grants = new Map<string, Level>([
    [ADA.toLowerCase(), level],
    [MEL.toLowerCase(), level],
  ]);
  let calendar: Doc = Calendar.utils.createDocument();
  const apply = (list: readonly Action[]) => {
    calendar = list.reduce((doc, action) => reducer(doc, action), calendar);
  };
  apply(
    members.map(([id, name, role]) =>
      Calendar.actions.addMember({ id, name, role, joinedAt: at }),
    ),
  );

  // The decisions of Switchboard's own authorization service.
  const RANK = { READ: 1, WRITE: 2, ADMIN: 3 };
  const everyone = policy === "OPEN";
  const has = (address: string | undefined, level: Level) => {
    const grant = grants.get(address?.toLowerCase() ?? "");
    return grant ? RANK[grant] >= RANK[level] : false;
  };
  const listed = policy === "DOCUMENT_PERMISSIONS";
  const authorizationService = {
    config: { policy, admins: [ROOT], defaultProtection: true },
    canManage: async (_id: string, address?: string) =>
      everyone ||
      address === ROOT ||
      (listed && (address === OLA || has(address, "ADMIN"))),
    canWrite: async (id: string, address?: string) =>
      (await authorizationService.canManage(id, address)) ||
      (listed && (!isProtected || has(address, "WRITE"))),
    canRead: async (id: string, address?: string) =>
      (await authorizationService.canManage(id, address)) ||
      (listed && (!isProtected || has(address, "READ"))),
  };
  const documentPermissionService = {
    getUserPermission: async (_id: string, address: string) =>
      grants.get(address.toLowerCase()) ?? null,
    grantPermission: async (
      _id: string,
      address: string,
      level: Level,
      by: string,
    ) => {
      expect(await authorizationService.canManage("drive", by)).toBe(true);
      grants.set(address.toLowerCase(), level);
    },
    revokePermission: async (_id: string, address: string) => {
      if (world.failGrants) throw new Error("The database is away.");
      grants.delete(address.toLowerCase());
    },
  };
  const clients = {
    read: {
      find: async () => ({ results: [calendar] }),
      get: async () => calendar,
    },
    write: {
      execute: async (_id: string, _branch: string, list: Action[]) => {
        const before = calendar;
        apply(list);
        const operations = calendar.operations.global ?? [];
        const failed = operations
          .slice(before.operations.global?.length ?? 0)
          .find((operation) => operation.error);
        if (failed) throw new Error(failed.error);
        return { readable: Promise.resolve({ job: {} }) };
      },
    },
  };
  const subgraph = Object.create(
    CalendarApiSubgraph.prototype,
  ) as CalendarApiSubgraph;
  for (const [key, value] of Object.entries({
    authorizationService,
    documentPermissionService: listed ? documentPermissionService : undefined,
    resolveCanonicalDocumentId: async () => "drive",
    assertCanRead: async (id: string, request: Context) => {
      if (!(await authorizationService.canRead(id, request.user?.address)))
        throw new Error("Forbidden");
    },
  }))
    Object.defineProperty(subgraph, key, { value });

  const call = async (
    name: string,
    caller: string,
    args: Record<string, unknown>,
  ) => {
    const found = [...compiled.bindings.values()].find(
      (binding) => "fieldName" in binding && binding.fieldName === name,
    );
    if (found?.kind !== "mutation") throw new Error(`No mutation ${name}.`);
    return (await found.resolve({
      parent: undefined,
      args: { driveId: "drive", actorId: caller, ...args },
      request: {
        user: everyone ? undefined : { address: caller },
        clients,
      } as unknown as Context,
      info: {} as GraphQLResolveInfo,
      subgraph,
    })) as { access: string | null };
  };
  return {
    call,
    grants,
    world,
    add: (
      caller: string,
      address: string,
      more: Record<string, unknown> = {},
    ) => call("calendarAddMember", caller, { address, name: "Bea", ...more }),
    remove: (caller: string, memberId: string) =>
      call("calendarRemoveMember", caller, { memberId }),
    grantOf: (address: string) => grants.get(address.toLowerCase()) ?? null,
    members: () =>
      calendar.state.global.members.map((member) => [member.id, member.role]),
  };
}
const idsIn = (world: ReturnType<typeof setUp>) =>
  world.members().map(([id]) => id);

describe("calendarAddMember", () => {
  it("adds a lower-case address in its stored form, with access", async () => {
    const world = setUp();
    const saved = await world.add(OLA, `  ${BEA.toLowerCase()} `);
    expect(saved.access).toBe("GIVEN");
    expect(world.members().at(-1)).toEqual([BEA, "MEMBER"]);
    expect(world.grantOf(BEA)).toBe("READ");
  });

  it.each(["OWNER", "ADMIN", "GUEST"])(
    "gives READ for the role %s too: the server writes for everybody",
    async (role) => {
      const world = setUp();
      await world.add(OLA, BEA, { role });
      expect(world.members().at(-1)).toEqual([BEA, role]);
      expect(world.grantOf(BEA)).toBe("READ");
    },
  );

  it("is for owners and admins", async () => {
    const world = setUp();
    await expect(world.add(MEL, BEA)).rejects.toThrow(
      "to manage this calendar's members",
    );
    expect(idsIn(world)).not.toContain(BEA);
    expect(world.grantOf(BEA)).toBeNull();
  });

  it("lets only an owner add an owner", async () => {
    const world = setUp();
    await expect(world.add(ADA, BEA, { role: "OWNER" })).rejects.toThrow(
      "to add an owner",
    );
    await world.add(OLA, BEA, { role: "OWNER" });
    expect(world.members().at(-1)).toEqual([BEA, "OWNER"]);
  });

  it("refuses what isn't an address, and a role that isn't one", async () => {
    const world = setUp();
    for (const address of ["", "0x12", "guest-1", `${BEA}0`, "bea.eth"])
      await expect(world.add(OLA, address)).rejects.toThrow("40 letters");
    await expect(world.add(OLA, BEA, { role: "BOSS" })).rejects.toThrow("role");
    expect(world.members()).toHaveLength(3);
  });

  it("gives no access without a member: a name is needed", async () => {
    const world = setUp();
    await expect(world.add(OLA, BEA, { name: " " })).rejects.toThrow("name");
    expect(world.grantOf(BEA)).toBeNull();
  });

  it("never lists somebody twice, whatever the case", async () => {
    const world = setUp({
      members: [
        [OLA, "Ola", "OWNER"],
        [MEL.toLowerCase(), "Mel", "MEMBER"],
      ],
    });
    for (const address of [MEL, MEL.toLowerCase()])
      await expect(world.add(OLA, address)).rejects.toThrow(
        "Mel is already a member",
      );
    // Signed in with the other case, they are still the member.
    await world.call("calendarJoin", MEL, { yourName: "Mel again" });
    await world.call("calendarUpdateProfile", MEL, { name: "Melanie" });
    expect(idsIn(world)).toEqual([OLA, MEL.toLowerCase()]);
  });

  it("adds without access when the caller doesn't manage the drive", async () => {
    const world = setUp();
    expect((await world.add(ADA, BEA)).access).toBe("NEEDS_ACCESS");
    expect(idsIn(world)).toContain(BEA);
    expect(world.grantOf(BEA)).toBeNull();
    // Somebody who does manage it adds them again, which gives the access.
    expect((await world.add(OLA, BEA, { role: "ADMIN" })).access).toBe("GIVEN");
    expect(world.members().at(-1)).toEqual([BEA, "MEMBER"]);
    expect(world.grantOf(BEA)).toBe("READ");
  });

  it.each(["READ", "WRITE", "ADMIN"] as const)(
    "neither raises nor lowers who has %s",
    async (had) => {
      const world = setUp();
      world.grants.set(BEA.toLowerCase(), had);
      expect((await world.add(OLA, BEA)).access).toBe("HAD");
      expect(world.grantOf(BEA)).toBe(had);
    },
  );

  it("has no access to give on a Switchboard without permissions", async () => {
    const world = setUp({ policy: "OPEN" });
    expect((await world.add(OLA, BEA)).access).toBe("OPEN");
    expect(idsIn(world)).toContain(BEA);
  });

  it("says when only the Switchboard's admins get in", async () => {
    const world = setUp({
      policy: "ADMIN_ONLY",
      members: [[ROOT, "Root", "OWNER"]],
    });
    expect((await world.add(ROOT, BEA)).access).toBe("NEEDS_ACCESS");
  });
});

describe("calendarRemoveMember", () => {
  it.each(["READ", "WRITE"] as const)("takes %s back", async (level) => {
    const world = setUp({ level });
    expect((await world.remove(OLA, MEL.toLowerCase())).access).toBe("TAKEN");
    expect(idsIn(world)).toEqual([OLA, ADA]);
    expect(world.grantOf(MEL)).toBeNull();
    await expect(
      world.call("calendarJoin", MEL, { yourName: "Mel" }),
    ).rejects.toThrow("Forbidden");
  });

  it("leaves the access when the caller doesn't manage the drive", async () => {
    const world = setUp();
    expect((await world.remove(ADA, MEL)).access).toBe("KEEPS_ACCESS");
    expect(idsIn(world)).toEqual([OLA, ADA]);
    expect(world.grantOf(MEL)).toBe("READ");
    // What is left is to look: they don't get back in by themselves.
    await expect(
      world.call("calendarJoin", MEL, { yourName: "Mel" }),
    ).rejects.toThrow("not join it yourself");
  });

  it("leaves whoever manages the drive their access", async () => {
    const world = setUp();
    world.grants.set(MEL.toLowerCase(), "ADMIN");
    expect((await world.remove(OLA, MEL)).access).toBe("MANAGES_DRIVE");
    expect(world.grantOf(MEL)).toBe("ADMIN");
    const owned = setUp({
      members: [
        [ROOT, "Root", "OWNER"],
        [OLA, "Ola", "MEMBER"],
      ],
    });
    expect((await owned.remove(ROOT, OLA)).access).toBe("MANAGES_DRIVE");
  });

  it("keeps the member when their access can't be taken just now", async () => {
    const world = setUp();
    world.world.failGrants = true;
    await expect(world.remove(OLA, MEL)).rejects.toThrow("away");
    expect(idsIn(world)).toContain(MEL);
  });

  it("isn't for oneself, for others' owners, or for strangers", async () => {
    const world = setUp();
    await expect(world.remove(OLA, OLA.toLowerCase())).rejects.toThrow(
      "You can't remove yourself",
    );
    await expect(world.remove(ADA, OLA)).rejects.toThrow("to remove an owner");
    await expect(world.remove(MEL, ADA)).rejects.toThrow("members");
    world.grants.set(BEA.toLowerCase(), "WRITE");
    await expect(world.remove(OLA, BEA)).rejects.toThrow("isn't a member");
    expect(world.grantOf(BEA)).toBe("WRITE");
    expect(world.members()).toHaveLength(3);
  });

  it("removes a second entry of the same person and keeps their access", async () => {
    const world = setUp({
      members: [
        [OLA, "Ola", "OWNER"],
        [MEL, "Mel", "MEMBER"],
        [MEL.toLowerCase(), "Mel", "MEMBER"],
      ],
    });
    expect((await world.remove(OLA, MEL.toLowerCase())).access).toBeNull();
    expect(idsIn(world)).toEqual([OLA, MEL]);
    expect(world.grantOf(MEL)).toBe("READ");
  });

  it("says that a drive open to everyone stays open", async () => {
    expect((await setUp({ isProtected: false }).remove(OLA, MEL)).access).toBe(
      "OPEN",
    );
    expect((await setUp({ policy: "OPEN" }).remove(OLA, MEL)).access).toBe(
      "OPEN",
    );
  });
});
