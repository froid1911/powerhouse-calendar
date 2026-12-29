/** The three answers to an invitation, in the words of members and guests. */
import type { Response } from "./api.js";

export const ANSWER_LABELS: Record<Response, string> = {
  YES: "Yes",
  MAYBE: "Maybe",
  NO: "No",
};

/** Beside the name of whoever gave it. */
export const ANSWER_TEXT: Record<Response, string> = {
  YES: "Coming",
  MAYBE: "Maybe",
  NO: "Not coming",
};

/** "3 yes, 1 waiting", over the answers of everybody on the list. */
export function countAnswers(answers: ReadonlyArray<Response | null>): string {
  const counted = [
    { answer: "YES", word: "yes" },
    { answer: "NO", word: "no" },
    { answer: "MAYBE", word: "maybe" },
    { answer: null, word: "waiting" },
  ];
  return counted
    .map(({ answer, word }) => ({
      word,
      count: answers.filter((one) => one === answer).length,
    }))
    .filter(({ count }) => count > 0)
    .map(({ count, word }) => `${count} ${word}`)
    .join(", ");
}
