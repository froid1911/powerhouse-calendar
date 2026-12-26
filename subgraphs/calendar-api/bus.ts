/** In-process event bus for calendar changes, used by GraphQL subscriptions. */
export type CalendarBusKind =
  | "CALENDAR_UPDATED"
  | "EVENT_CREATED"
  | "EVENT_UPDATED"
  | "EVENT_STATUS"
  | "ROOM_UPDATED"
  | "ROOM_CHAT"
  | "ROOM_HAND";

export type CalendarBusEvent = {
  kind: CalendarBusKind;
  driveId: string;
  calendarId?: string | null;
  roomId?: string | null;
  eventId?: string | null;
  at: string;
};

type Listener = (event: CalendarBusEvent) => void;

const BUS_KEY = Symbol.for("calendar.bus");

function listeners(): Set<Listener> {
  const holder = globalThis as { [BUS_KEY]?: Set<Listener> };
  holder[BUS_KEY] ??= new Set<Listener>();
  return holder[BUS_KEY];
}

export function publish(event: CalendarBusEvent): void {
  for (const listener of listeners()) {
    try {
      listener(event);
    } catch {
      // Subscriber failures must not block other listeners.
    }
  }
}

export function subscribe(
  driveId: string,
): AsyncIterableIterator<CalendarBusEvent> {
  const queue: CalendarBusEvent[] = [];
  let wake: ((result: IteratorResult<CalendarBusEvent>) => void) | undefined;
  let done = false;

  const listener: Listener = (event) => {
    if (event.driveId !== driveId) return;
    if (wake) {
      const resolve = wake;
      wake = undefined;
      resolve({ value: event, done: false });
    } else if (queue.length < 1000) {
      queue.push(event);
    }
  };
  listeners().add(listener);

  return {
    [Symbol.asyncIterator]() {
      return this;
    },
    next(): Promise<IteratorResult<CalendarBusEvent>> {
      if (done) return Promise.resolve({ value: undefined, done: true });
      if (queue.length > 0) {
        const event = queue.shift();
        if (event) return Promise.resolve({ value: event, done: false });
      }
      const { promise, resolve } =
        Promise.withResolvers<IteratorResult<CalendarBusEvent>>();
      wake = resolve;
      return promise;
    },
    return() {
      done = true;
      listeners().delete(listener);
      queue.length = 0;
      wake?.({ value: undefined, done: true });
      wake = undefined;
      return Promise.resolve({
        value: undefined,
        done: true,
      } as IteratorResult<CalendarBusEvent>);
    },
    throw(error: Error) {
      done = true;
      listeners().delete(listener);
      return Promise.reject(error);
    },
  };
}
