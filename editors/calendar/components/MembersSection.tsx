import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { isWallet, sameId } from "../../../lib/address.js";
import { can } from "../../../lib/schedule.js";
import type { CalendarMember, CalendarRole, MemberAccess } from "../lib/api.js";
import { addedText, removedText } from "../lib/members.js";
import { nameAtRenown, useRenownBase } from "../lib/renown.js";
import type { Calendar } from "../lib/use-calendar.js";
import {
  Avatar,
  Button,
  Field,
  IconButton,
  Input,
  Notice,
  Select,
} from "./ui.js";

const ROLES: Record<CalendarRole, string> = {
  OWNER: "Owner",
  ADMIN: "Admin",
  MEMBER: "Member",
  GUEST: "Guest",
};

/** The members come last in a long dialog, so what opens there may be below its edge. */
const intoView = (element: HTMLElement | null) => {
  element?.scrollIntoView({ block: "nearest" });
};

/** Only an owner makes somebody else an owner. */
function RoleOptions({ mine }: { mine: CalendarRole | undefined }): ReactNode {
  return Object.entries(ROLES)
    .filter(([role]) => role !== "OWNER" || mine === "OWNER")
    .map(([role, label]) => (
      <option key={role} value={role}>
        {label}
      </option>
    ));
}

/** The people of the calendar. Every change here takes effect at once. */
export function MembersSection({ calendar }: { calendar: Calendar }) {
  const { snapshot, me, run, features } = calendar;
  const manages = me ? can(me.role, "manageMembers", false) : false;
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  if (!snapshot) return null;

  async function remove(member: CalendarMember) {
    setRemoving(null);
    let access: MemberAccess | null = null;
    const removed = await run(
      `remove ${member.name}`,
      async (api) => {
        const next = await api.removeMember(member.id);
        access = next.access ?? null;
        return next;
      },
      setSaid,
    );
    if (removed) setSaid(removedText(member.name, access));
  }

  return (
    <section>
      <div className="mb-2 flex min-h-10 items-center justify-between gap-3">
        <h3 className="font-medium">Members</h3>
        {manages && !adding && (
          <Button
            icon="personAdd"
            onClick={() => {
              setSaid(null);
              setAdding(true);
            }}
          >
            Add member
          </Button>
        )}
      </div>
      {adding && (
        <AddMember
          calendar={calendar}
          onClose={() => setAdding(false)}
          onAdded={(name, access) => {
            setAdding(false);
            setSaid(addedText(name, access));
          }}
        />
      )}
      <div role="status">
        {said && (
          <p
            ref={intoView}
            className="mb-3 rounded-lg bg-(--cal-soft) px-3 py-2 text-sm text-(--cal-on-soft)"
          >
            {said}
          </p>
        )}
      </div>
      <ul className="space-y-1">
        {snapshot.members.map((member) => {
          const editable =
            manages &&
            member.id !== me?.id &&
            (member.role !== "OWNER" || me?.role === "OWNER");
          const asking = editable && removing === member.id;
          return (
            <li
              key={member.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-2 py-1 text-sm"
            >
              <Avatar id={member.id} name={member.name} />
              <span className="min-w-0 flex-1">
                <span className="block truncate">
                  {member.name}
                  {member.id === me?.id && " (you)"}
                </span>
                {member.email && (
                  <span className="block truncate text-xs text-(--cal-dim)">
                    {member.email}
                  </span>
                )}
              </span>
              {asking ? (
                <>
                  <Button
                    variant="danger"
                    className="border border-(--cal-line)"
                    onClick={() => void remove(member)}
                  >
                    Remove
                  </Button>
                  <Button onClick={() => setRemoving(null)}>Keep</Button>
                  <p ref={intoView} className="w-full pl-11 text-(--cal-dim)">
                    {features?.checksIdentity
                      ? `${member.name} can't open the calendar any more after this.`
                      : `${member.name} leaves the list, but can join again: this workspace is open to everyone.`}
                  </p>
                </>
              ) : editable ? (
                <>
                  <Select
                    aria-label={`Role of ${member.name}`}
                    className="!w-32"
                    value={member.role}
                    onChange={(change) =>
                      void run(`change the role of ${member.name}`, (api) =>
                        api.setMemberRole(
                          member.id,
                          change.target.value as CalendarRole,
                        ),
                      )
                    }
                  >
                    <RoleOptions mine={me?.role} />
                  </Select>
                  <IconButton
                    icon="trash"
                    label={`Remove ${member.name}`}
                    onClick={() => {
                      setSaid(null);
                      setRemoving(member.id);
                    }}
                  />
                </>
              ) : (
                <span className="text-(--cal-dim)">{ROLES[member.role]}</span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function AddMember({
  calendar,
  onClose,
  onAdded,
}: {
  calendar: Calendar;
  onClose: () => void;
  onAdded: (name: string, access: MemberAccess | null) => void;
}) {
  const { snapshot, me, run } = calendar;
  const renown = useRenownBase();
  const [address, setAddress] = useState("");
  const [name, setName] = useState("");
  /** The name that came from Renown. It goes when the address changes. */
  const [found, setFound] = useState<string | null>(null);
  const [role, setRole] = useState<CalendarRole>("MEMBER");
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const wallet = address.trim();
  const complete = isWallet(wallet);

  useEffect(() => {
    if (!renown || !complete) return;
    const controller = new AbortController();
    void nameAtRenown(renown, wallet, controller.signal).then((known) => {
      if (!known || controller.signal.aborted) return;
      setFound(known);
      // A name that was typed stays.
      setName((typed) => (typed.trim() ? typed : known));
    });
    return () => controller.abort();
  }, [renown, complete, wallet]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (adding) return;
    if (!complete) {
      setError("A wallet address is 0x and then 40 letters and digits.");
      return;
    }
    if (!name.trim()) {
      setError("Enter a name.");
      return;
    }
    setAdding(true);
    setError(null);
    let access: MemberAccess | null = null;
    let shown = name.trim();
    const added = await run(
      `add ${shown}`,
      async (api) => {
        const next = await api.addMember({
          address: wallet,
          name: shown,
          role,
        });
        access = next.access ?? null;
        shown =
          next.members.find((member) => sameId(member.id, wallet))?.name ??
          shown;
        return next;
      },
      setError,
    );
    setAdding(false);
    if (added) onAdded(shown, access);
  }

  if (!snapshot) return null;
  return (
    <form
      ref={intoView}
      noValidate
      onSubmit={(event) => void submit(event)}
      className="mb-4 space-y-4 rounded-2xl border border-(--cal-line) p-4"
    >
      <Field label="Wallet address" hint="The one they sign in with.">
        <Input
          autoFocus
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          placeholder="0x…"
          value={address}
          onChange={(change) => {
            const next = change.target.value;
            setAddress(next);
            setError(null);
            if (!sameId(next.trim(), wallet)) {
              if (found && name === found) setName("");
              setFound(null);
            }
          }}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name">
          <Input
            autoComplete="off"
            maxLength={80}
            value={name}
            onChange={(change) => {
              setName(change.target.value);
              setError(null);
            }}
          />
        </Field>
        <Field label="Role">
          <Select
            value={role}
            onChange={(change) => setRole(change.target.value as CalendarRole)}
          >
            <RoleOptions mine={me?.role} />
          </Select>
        </Field>
      </div>
      {error && (
        <div ref={intoView}>
          <Notice>{error}</Notice>
        </div>
      )}
      <div className="flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={adding}>
          {adding ? "Adding…" : "Add"}
        </Button>
      </div>
    </form>
  );
}
