/** Names that strangers type, and what of the team's names a stranger sees. */

const MAX_NAME = 40;
/** Control, direction and invisible signs, and those that only look empty. */
const UNSEEN = /[\p{C}\p{Default_Ignorable_Code_Point}\u2800]/gu;
const ADDRESS = /0x[0-9a-f]{40}|[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+/gi;

/** The name to show, or null when nothing of it can be seen. */
export function cleanName(typed: unknown): string | null {
  if (typeof typed !== "string") return null;
  const seen = typed
    .slice(0, 1000)
    .replace(/\s+/g, " ")
    .replace(UNSEEN, "")
    // More than two marks on one letter run over the lines around it.
    .replace(/(\p{M}{2})\p{M}+/gu, "$1")
    .trim();
  const name = Array.from(seen).slice(0, MAX_NAME).join("").trim();
  return /[^\s\p{M}]/u.test(name) ? name : null;
}

/** Cyrillic and Greek letters and digits, and the letters they look like. */
const FROM = "авекмнорстухіјѕԁӏαβεηικνορτυχıi0135";
const TO = "abekmhopctyxljsdlabenlkvoptuxlloles";
const LOOKALIKES = new Map(Array.from(FROM, (letter, at) => [letter, TO[at]]));

const fold = (name: string) =>
  Array.from(
    name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase(),
    (letter) => LOOKALIKES.get(letter) ?? letter,
  ).join("");

const words = (name: string): string[] =>
  fold(name).match(/[\p{L}\p{N}]+/gu) ?? [];

/** Whether a member could be meant: "frank" is like "Frank Miller". */
export function isLike(guest: string, member: string): boolean {
  const theirs = words(member);
  const all = words(guest);
  return (
    all.length > 0 &&
    (all.join("") === theirs.join("") ||
      all.every((word) => theirs.includes(word)))
  );
}

/** A second Anna is "Anna 2". */
export function freeName(name: string, taken: readonly string[]): string {
  const used = new Set(taken.map(fold));
  let free = name;
  for (let count = 2; used.has(fold(free)); count += 1)
    free = `${name} ${count}`;
  return free;
}

/** The team's words without wallet and e-mail addresses. */
export const forGuests = (text: string) => text.replace(ADDRESS, "…");

export function memberName(name: string): string {
  const shown = forGuests(name).trim();
  return /[\p{L}\p{N}]/u.test(shown) ? shown : "Member";
}

export const guestName = (name: string) => `${name} (guest)`;
