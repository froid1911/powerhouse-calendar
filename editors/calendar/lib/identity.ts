/** Who the reader is: the signed-in Renown user, or a guest this browser remembers. */
import { useLoginStatus, useUser } from "@powerhousedao/reactor-browser";
import { useEffect, useState } from "react";

const NAME_KEY = "calendar:me";
const EMAIL_KEY = "calendar:email";
const GUEST_KEY = "calendar:guest-id";
/** A sign-in that takes longer than this no longer holds up the calendar. */
const SIGN_IN_WAIT_MS = 4000;

function read(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage is blocked; the value lasts until the page closes.
  }
}

let guestId: string | undefined;
function getGuestId(): string {
  guestId ??= read(GUEST_KEY) || `guest-${crypto.randomUUID()}`;
  write(GUEST_KEY, guestId);
  return guestId;
}

export type Identity = {
  id: string;
  signedIn: boolean;
  /** False while a stored sign-in is still being checked. */
  settled: boolean;
  name: string;
  email: string;
};

export function rememberProfile(name: string, email: string): void {
  write(NAME_KEY, name);
  write(EMAIL_KEY, email);
}

export function useIdentity(): Identity {
  const user = useUser();
  const status = useLoginStatus();
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), SIGN_IN_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  const profileName = user?.profile?.username ?? user?.ens?.name ?? "";
  return {
    id: user?.address ?? getGuestId(),
    signedIn: Boolean(user?.address),
    settled:
      Boolean(user) ||
      waited ||
      (status !== "loading" && status !== "checking"),
    name: read(NAME_KEY) || profileName,
    email: read(EMAIL_KEY),
  };
}
