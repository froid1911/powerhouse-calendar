/**
 * Getting into a call. A video server that restarts is back within seconds,
 * and one whose relay doesn't take every connection takes the next one. So
 * the first failure isn't the end, and what is said at the end is what went
 * wrong.
 */

/**
 * The tries: how long each waits for the way of sound and picture, and how
 * long after it the next one comes when the server didn't answer. A good way
 * is open within a second or two, so the first tries don't wait long for it;
 * the last ones do, for a slow phone.
 */
export const TRIES = [
  { open: 4000, pause: 1000 },
  { open: 4000, pause: 2000 },
  { open: 6000, pause: 3000 },
  { open: 8000, pause: 4000 },
  { open: 10_000, pause: 5000 },
  { open: 15_000, pause: 0 },
];

/** The reader left while the call was still being connected. */
export class CallCancelled extends Error {
  constructor() {
    super("The call was left before it started.");
  }
}

type Problem = {
  text: string;
  /** What is said while it is tried again, or null when that can't help. */
  meanwhile: string | null;
  /** The server answers. Only the way for sound and picture is closed. */
  answers?: boolean;
};

/** What went wrong, in words, and whether another try can help. */
export function connectProblem(
  error: unknown,
  online = true,
  isGuest = false,
): Problem {
  const {
    reasonName,
    status,
    message = "",
  } = (error ?? {}) as {
    reasonName?: string;
    status?: number;
    message?: string;
  };
  if (reasonName === "NotAllowed" && status === 404)
    return {
      text: "The video server doesn't know this meeting. It may have ended.",
      meanwhile: null,
    };
  if (reasonName === "NotAllowed")
    return {
      text: isGuest
        ? "The video server refused to let you in. Tell the person who invited you."
        : "The video server refused to let you in. Whoever runs this Switchboard needs to check LIVEKIT_API_KEY and LIVEKIT_API_SECRET.",
      meanwhile: null,
    };
  if (!online)
    return {
      text: "You're offline. Check your connection and try again.",
      meanwhile: "You're offline. Trying again…",
    };
  if (/pc connection|peer ?connection/i.test(message))
    return {
      text: "The video server answers, but sound and video can't get through. Try again. If it stays like this, a VPN, a firewall or a browser extension may be blocking calls.",
      meanwhile: "Sound and video don't get through yet. Trying again…",
      answers: true,
    };
  return {
    text: "The video server doesn't answer. It may be restarting. Try again in a minute.",
    meanwhile: "The video server doesn't answer yet. Trying again…",
  };
}

/** The reason for the browser's console. An address in it can hold a pass. */
const reasonOf = (error: unknown): string => {
  const { reasonName, message } = (error ?? {}) as {
    reasonName?: string;
    message?: string;
  };
  return [reasonName, message]
    .filter(Boolean)
    .join(": ")
    .replace(/(access_token|join_request)=[^&\s]+/g, "$1=…");
};

/** A short code to pass on: a phone has no console to look into. */
const codeOf = (error: unknown): string => {
  const { reasonName, status } = (error ?? {}) as {
    reasonName?: string;
    status?: number;
  };
  return reasonName
    ? ` (${[reasonName, status].filter(Boolean).join(" ")})`
    : "";
};

/** Waits, but not for somebody who left meanwhile. */
export const sleep = (ms: number, left: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    left.addEventListener("abort", () => (clearTimeout(timer), resolve()), {
      once: true,
    });
  });

/** Connects, with a fresh pass for each try. */
export async function keepTrying<Pass, Call>(
  pass: () => Promise<Pass>,
  /** Connects, and gives the way of sound and picture `open` ms. */
  connect: (pass: Pass, open: number) => Promise<Call>,
  {
    left,
    waiting,
    isGuest,
    wait = sleep,
  }: {
    /** Aborted when the reader leaves. */
    left: AbortSignal;
    /** Another try follows. */
    waiting: (meanwhile: string) => void;
    /** They can't look after the server. */
    isGuest?: boolean;
    wait?: (ms: number, left: AbortSignal) => Promise<void>;
  },
): Promise<Call> {
  const stay = () => {
    if (left.aborted) throw new CallCancelled();
  };
  for (let tries = 0; ; tries += 1) {
    stay();
    // Switchboard says itself why it gives none.
    const own = await pass().catch((error: unknown) => {
      stay();
      throw error;
    });
    stay();
    try {
      return await connect(own, TRIES[tries].open);
    } catch (error) {
      stay();
      console.warn(
        `[calendar] joining the call failed (try ${tries + 1}): ${reasonOf(error)}`,
      );
      const { text, meanwhile, answers } = connectProblem(
        error,
        globalThis.navigator?.onLine !== false,
        isGuest,
      );
      if (meanwhile === null || tries === TRIES.length - 1)
        throw new Error(text + codeOf(error));
      waiting(meanwhile);
      if (!answers) await wait(TRIES[tries].pause, left);
    }
  }
}
