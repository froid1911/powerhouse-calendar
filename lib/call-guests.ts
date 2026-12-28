/** What the server and the pages have to agree on about guests in a call. */

/** Members are `m_…` in a call, or their address if they came with 1.0.9. */
export const isGuest = (id: string) => id.startsWith("g_");

/** For everybody who only sees a name, such as a page of an older version. */
const MARK = " (guest)";
export const guestName = (name: string) => name + MARK;
export const withoutMark = (name: string) =>
  name.endsWith(MARK) ? name.slice(0, -MARK.length) : name;

/** LiveKit's message to guests: something changed, so ask the server. */
export const NEWS_TOPIC = "calendar-news";

export const MOST_LETTERS = 500;
