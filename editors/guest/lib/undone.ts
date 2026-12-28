/** Why a message wasn't sent or a hand not moved. The text stays in its field. */
export const UNDONE: Record<"chat" | "hand", Record<string, string>> = {
  chat: {
    NO_ANSWER: "Your message wasn't sent. Check your internet and try again.",
    NOT_IN_CALL:
      "Your message wasn't sent, as you aren't connected. Try again in a moment.",
    TOO_FAST: "That was too fast. Wait a moment, then send it again.",
    TOO_LONG: "Your message is too long. Send it in two parts.",
    EMPTY: "There is nothing in your message.",
  },
  hand: {
    NO_ANSWER: "That didn't work. Check your internet and try again.",
    NOT_IN_CALL: "You aren't connected right now. Try again in a moment.",
    TOO_FAST: "That was too fast. Wait a moment, then try again.",
  },
};
