/**
 * Getting into a call. A video server that restarts is back within seconds,
 * so the first failure isn't the end, and what is said at the end is what
 * went wrong.
 */

/** How long after each failed try the next one comes. */
export const TRY_AGAIN_MS = [1000, 3000, 6000];

/** The reader left while the call was still being connected. */
export class CallCancelled extends Error {
  constructor() {
    super("The call was left before it started.");
  }
}

/** What went wrong, in words, and whether another try can help. */
export function connectProblem(
  error: unknown,
  online = true,
): { text: string; again: boolean } {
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
      again: false,
    };
  if (reasonName === "NotAllowed")
    return {
      text: "The video server refused to let you in. Whoever runs this Switchboard needs to check LIVEKIT_API_KEY and LIVEKIT_API_SECRET.",
      again: false,
    };
  if (!online)
    return {
      text: "You're offline. Check your connection and try again.",
      again: true,
    };
  // The server answered; it is the way for sound and picture that is closed.
  if (/pc connection|peer ?connection/i.test(message))
    return {
      text: "The video server answers, but sound and video can't get through. A VPN, a firewall or a browser extension may be blocking calls.",
      again: true,
    };
  return {
    text: "The video server doesn't answer. It may be restarting. Try again in a minute.",
    again: true,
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
const sleep = (ms: number, left: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    left.addEventListener("abort", () => (clearTimeout(timer), resolve()), {
      once: true,
    });
  });

/** Connects, with a fresh pass for each try. */
export async function keepTrying<Pass, Call>(
  pass: () => Promise<Pass>,
  connect: (pass: Pass) => Promise<Call>,
  {
    left,
    waiting,
    wait = sleep,
  }: {
    /** Aborted when the reader leaves. */
    left: AbortSignal;
    /** Another try follows. */
    waiting: () => void;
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
      return await connect(own);
    } catch (error) {
      stay();
      console.warn(
        `[calendar] joining the call failed (try ${tries + 1}): ${reasonOf(error)}`,
      );
      const { text, again } = connectProblem(
        error,
        globalThis.navigator?.onLine !== false,
      );
      const pause = TRY_AGAIN_MS[tries];
      if (!again || pause === undefined) throw new Error(text + codeOf(error));
      waiting();
      await wait(pause, left);
    }
  }
}
