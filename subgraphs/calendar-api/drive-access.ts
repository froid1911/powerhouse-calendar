/**
 * Membership and access to the drive. A member needs READ on the calendar's
 * drive, and no more: the server writes for them, by their role in the
 * calendar. With WRITE they could change its documents past those roles. Up to
 * 1.0.9 members got WRITE, which goes on working. The documents in the drive
 * inherit the grant.
 *
 * Both functions act with the caller's own rights. They ask the check that
 * Switchboard's own `grantDocumentPermission` asks, so a calendar's admin who
 * doesn't manage the drive can't give or take access through the calendar.
 */
import { AuthorizationPolicy, type Subgraph } from "@powerhousedao/reactor-api";
import { isWallet } from "../../lib/address.js";

type Authorization = Subgraph["authorizationService"];
export type DriveId = Parameters<Authorization["canManage"]>[0];

export type DriveAccess = {
  authorization: Pick<Authorization, "config" | "canRead" | "canManage">;
  grants: Pick<
    NonNullable<Subgraph["documentPermissionService"]>,
    "getUserPermission" | "grantPermission" | "revokePermission"
  > | null;
  driveId: DriveId;
  /** The signed-in address of whoever asks for the change. */
  caller: string | undefined;
};

export type GivenAccess =
  /** This Switchboard lets everyone in. */
  | "OPEN"
  /** They could use the calendar already. */
  | "HAD"
  | "GIVEN"
  /** The caller may not give access: somebody who manages the drive has to. */
  | "NEEDS_ACCESS";

export type TakenAccess =
  /** This Switchboard, or this drive, lets everyone in. */
  | "OPEN"
  | "TAKEN"
  /** They own or manage the drive, or run the Switchboard. */
  | "MANAGES_DRIVE"
  /** The caller may not take access: somebody who manages the drive has to. */
  | "KEEPS_ACCESS";

const isOpen = ({ authorization }: DriveAccess) =>
  authorization.config.policy === AuthorizationPolicy.OPEN;

async function callerManages(access: DriveAccess): Promise<boolean> {
  const { authorization, driveId, caller } = access;
  return Boolean(caller) && authorization.canManage(driveId, caller);
}

/** Never changes a grant: somebody who can already read is left alone. */
export async function giveAccess(
  access: DriveAccess,
  person: string,
): Promise<GivenAccess> {
  const { authorization, grants, driveId, caller } = access;
  if (isOpen(access)) return "OPEN";
  if (await authorization.canRead(driveId, person)) return "HAD";
  if (!grants || !caller || !(await callerManages(access)))
    return "NEEDS_ACCESS";
  await grants.grantPermission(driveId, person, "READ", caller);
  return "GIVEN";
}

export async function takeAccess(
  access: DriveAccess,
  person: string,
): Promise<TakenAccess> {
  const { authorization, grants, driveId } = access;
  if (isOpen(access)) return "OPEN";
  if (isWallet(person)) {
    if (await authorization.canManage(driveId, person)) return "MANAGES_DRIVE";
    if (
      (await grants?.getUserPermission(driveId, person)) &&
      (await callerManages(access))
    )
      await grants?.revokePermission(driveId, person);
  }
  if (await authorization.canRead(driveId, undefined)) return "OPEN";
  return (await authorization.canRead(driveId, person))
    ? "KEEPS_ACCESS"
    : "TAKEN";
}
