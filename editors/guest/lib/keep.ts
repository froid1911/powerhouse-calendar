/** What this browser remembers of a visit. Without storage: until it reloads. */

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const PREFIX = "calendar:guest";
/** Somebody else may sit at this computer by then. */
const NAME_KEPT_MS = 7 * 24 * 60 * 60_000;

function safely<T>(run: () => T): T | null {
  try {
    return run();
  } catch {
    return null;
  }
}

/** How the reader's microphone and camera were in the call. */
export type Devices = { micOn: boolean; cameraOn: boolean };

export type Keep = ReturnType<typeof keepFor>;

/**
 * `link` is what stands after the `#`. Its first half names it and opens
 * nothing alone.
 */
export function keepFor(
  link: string,
  local: Store | null = safely(() => localStorage),
  tab: Store | null = safely(() => sessionStorage),
) {
  const [id] = link.split(".");
  const visit = `${PREFIX}:visit:${id}`;
  const inCall = `${PREFIX}:call:${id}`;
  const answer = `${PREFIX}:answer:${id}`;
  const read = (store: Store | null, name: string) =>
    safely(() => store?.getItem(name)) ?? null;
  const write = (store: Store | null, name: string, value: string | null) =>
    safely(() =>
      value === null ? store?.removeItem(name) : store?.setItem(name, value),
    );
  /** One that was last used 7 days ago, or nobody knows when, is deleted. */
  const readName = (): string => {
    const kept = safely(
      () =>
        JSON.parse(read(local, `${PREFIX}:name`) ?? "null") as {
          name?: unknown;
          at?: unknown;
        } | null,
    );
    if (
      typeof kept?.name === "string" &&
      typeof kept.at === "number" &&
      Date.now() - kept.at < NAME_KEPT_MS
    )
      return kept.name;
    write(local, `${PREFIX}:name`, null);
    return "";
  };
  return {
    /** The key of the visit: with it nobody has to let them in again. */
    key: () => read(local, visit),
    setKey: (key: string | null) => write(local, visit, key),
    /** The key of the answer to the invitation: only with it one can change it. */
    answerKey: () => read(local, answer),
    setAnswerKey: (key: string | null) => write(local, answer, key),
    name: readName,
    setName: (name: string) =>
      write(local, `${PREFIX}:name`, JSON.stringify({ name, at: Date.now() })),
    /** Set while this tab is in the call, so that a reload goes back into it. */
    call: (): Devices | null =>
      safely(() => JSON.parse(read(tab, inCall) ?? "null") as Devices | null),
    setCall: (devices: Devices | null) =>
      write(tab, inCall, devices && JSON.stringify(devices)),
  };
}
