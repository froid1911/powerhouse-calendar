/**
 * A timer that keeps its time in a hidden tab. Browsers slow a page's own
 * timers there, down to one a minute, and a guest who isn't heard of for 15
 * seconds is off the waiting list. A worker's timers go on. Chrome spares the
 * page's timers when a request lies between them, but nobody promises that.
 */
export type After = (ms: number, run: () => void) => () => void;

const pageTimer: After = (ms, run) => {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
};

const WORKER = `const timers = new Map();
onmessage = ({ data: { id, ms } }) => {
  clearTimeout(timers.get(id));
  timers.delete(id);
  if (ms !== null)
    timers.set(id, setTimeout(() => {
      timers.delete(id);
      postMessage(id);
    }, ms));
};`;

export function clock(): After {
  let worker: Worker;
  try {
    const file = URL.createObjectURL(
      new Blob([WORKER], { type: "text/javascript" }),
    );
    worker = new Worker(file);
  } catch {
    return pageTimer;
  }
  const waiting = new Map<number, () => void>();
  let last = 0;
  let isBroken = false;
  worker.onmessage = ({ data }: MessageEvent<number>) => {
    const run = waiting.get(data);
    waiting.delete(data);
    run?.();
  };
  worker.onerror = () => {
    isBroken = true;
    const left = [...waiting.values()];
    waiting.clear();
    for (const run of left) run();
  };
  return (ms, run) => {
    if (isBroken) return pageTimer(ms, run);
    const id = ++last;
    waiting.set(id, run);
    worker.postMessage({ id, ms });
    return () => {
      if (waiting.delete(id)) worker.postMessage({ id, ms: null });
    };
  };
}
