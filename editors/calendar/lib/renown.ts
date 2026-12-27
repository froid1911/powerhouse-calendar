/** Names from Renown, asked for in the browser as Connect does it. */
import { useRenown, useRenownUrl } from "@powerhousedao/reactor-browser";

const TIMEOUT_MS = 8000;

/** The Renown that Connect uses. */
export function useRenownBase(): string | null {
  const renown = useRenown();
  const configured = useRenownUrl();
  const base =
    (renown && typeof renown === "object" ? renown.baseUrl : undefined) ??
    configured;
  return base ? base.replace(/\/+$/, "") : null;
}

/** A profile. Everything in it is the person's own to write. */
type Profile = {
  displayName?: unknown;
  username?: unknown;
  handle?: unknown;
};

const PROFILES = `query($input: RenownUsersInput!) {
  renownUsers(input: $input) { displayName username handle }
}`;

async function ask(
  url: string,
  signal: AbortSignal,
  body?: unknown,
): Promise<unknown> {
  const response = await fetch(url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
    ...(body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
  });
  if (!response.ok) throw new Error(`Renown answered ${response.status}.`);
  return response.json();
}

/** The Switchboard with every profile, which Renown names. */
async function readProfile(
  base: string,
  address: string,
  signal: AbortSignal,
): Promise<Profile | null> {
  const { endpoint } = (await ask(`${base}/api/switchboard`, signal)) as {
    endpoint: string;
  };
  const { data } = (await ask(endpoint, signal, {
    query: PROFILES,
    variables: { input: { ethAddresses: [address] } },
  })) as { data?: { renownUsers?: Profile[] } | null };
  if (!Array.isArray(data?.renownUsers)) throw new Error("No profiles.");
  return data.renownUsers[0] ?? null;
}

/** Connect's own way. It knows less, and works without that Switchboard. */
async function readBasicProfile(
  base: string,
  address: string,
  signal: AbortSignal,
): Promise<Profile | null> {
  const { profile } = (await ask(`${base}/api/profile`, signal, {
    ethAddress: address,
  })) as { profile?: Profile | null };
  return profile ?? null;
}

/** What somebody is called at Renown. Null without a name, or without an answer. */
export async function nameAtRenown(
  base: string,
  address: string,
  signal: AbortSignal,
): Promise<string | null> {
  const profile = await readProfile(base, address, signal)
    .catch(() => readBasicProfile(base, address, signal))
    .catch(() => null);
  for (const value of [
    profile?.displayName,
    profile?.username,
    profile?.handle,
  ]) {
    const name = typeof value === "string" ? value.trim().slice(0, 80) : "";
    // Without a name of their own, the username is only their address.
    if (name && !/^0x[\da-f.…]+$/i.test(name)) return name;
  }
  return null;
}
