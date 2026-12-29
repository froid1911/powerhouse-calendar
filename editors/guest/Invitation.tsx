/**
 * The guests' page before the meeting: whether they are coming, and the entry
 * for their own calendar. It asks for no camera and no microphone.
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Icon, type IconName } from "../calendar/components/icons.js";
import { Button, Field, Input, Notice } from "../calendar/components/ui.js";
import { ANSWER_LABELS } from "../calendar/lib/answers.js";
import { REPEAT_LABELS } from "../calendar/lib/schedule.js";
import { Heading, Meeting } from "./Door.js";
import type { Answer, Card } from "./lib/guest-api.js";
import {
  entryOf,
  googleLink,
  microsoft365Link,
  outlookLink,
  saveFile,
} from "./lib/own-calendar.js";
import type { Visit, VisitState } from "./lib/visit.js";
import { opens } from "./lib/when.js";
import { answerTitle, keptFor, PROBLEMS } from "./lib/words.js";

const ANSWERS: readonly Answer[] = ["YES", "MAYBE", "NO"];

const APPS: Array<{
  name: string;
  icon: IconName;
  link: typeof googleLink;
}> = [
  { name: "Google Calendar", icon: "calendar", link: googleLink },
  { name: "Outlook", icon: "mail", link: outlookLink },
  { name: "Microsoft 365", icon: "briefcase", link: microsoft365Link },
];

const APP_BUTTON =
  "inline-flex h-12 min-w-0 items-center gap-2.5 rounded-full border border-(--cal-dim)/40 px-4 text-sm font-medium transition hover:bg-(--cal-hover)";

/** Plain links: nothing of these companies is loaded or asked before a press. */
function OwnCalendar({
  card,
  url,
  isMoved,
}: {
  card: Card;
  url: string;
  isMoved: boolean;
}) {
  const entry = entryOf(card, url);
  if (!entry) return null;
  return (
    <section aria-labelledby="own-calendar">
      <h2 id="own-calendar" className="font-medium">
        {isMoved ? "Add the new time to your calendar" : "Add to your calendar"}
      </h2>
      <div className="mt-3 grid grid-cols-2 gap-2 max-[21rem]:grid-cols-1!">
        {APPS.map(({ name, icon, link }) => (
          <a
            key={name}
            href={link(entry)}
            target="_blank"
            rel="noopener noreferrer"
            className={APP_BUTTON}
          >
            <Icon name={icon} className="text-lg text-(--cal-dim)" />
            {name}
          </a>
        ))}
        <button
          type="button"
          className={APP_BUTTON}
          onClick={() => saveFile(entry)}
        >
          <Icon name="download" className="text-lg text-(--cal-dim)" />
          Apple or other
        </button>
      </div>
      {(isMoved || card.repeats) && (
        <p className="mt-2 text-sm text-(--cal-dim)">
          {isMoved && "The old entry stays there until you delete it. "}
          {card.repeats && "Outlook and Microsoft 365 add only the next date."}
        </p>
      )}
    </section>
  );
}

export function Invitation({
  visit,
  state,
  card,
  url,
  name,
  setName,
}: {
  visit: Pick<Visit, "answer">;
  state: Pick<VisitState, "mine" | "asking" | "problem">;
  card: Card;
  /** The whole guest link, for the entry in their calendar. */
  url: string;
  name: string;
  setName: (name: string) => void;
}) {
  const { mine, asking } = state;
  const [isChanging, setChanging] = useState(false);
  const [pressed, setPressed] = useState<Answer | null>(null);
  const [nameMissing, setNameMissing] = useState(false);
  /** Their calendar has the old time, also once they have answered again. */
  const [isMoved, setMoved] = useState(false);
  if (mine?.isOld && !isMoved) setMoved(true);
  const field = useRef<HTMLInputElement>(null);

  // On a phone the keyboard would cover what the page is about.
  useEffect(() => {
    if (matchMedia("(pointer: fine)").matches && !field.current?.value)
      field.current?.focus();
  }, []);

  async function say(answer: Answer) {
    if (asking) return;
    if (!name.trim()) {
      setNameMissing(true);
      field.current?.focus();
      return;
    }
    setPressed(answer);
    if (await visit.answer(name.trim(), answer)) setChanging(false);
  }

  const problem = nameMissing
    ? PROBLEMS.NAME
    : state.problem && PROBLEMS[state.problem];
  const isAnswered = mine && !mine.isOld && !isChanging;
  /** What they said stands out while they change it. */
  const before = mine && !mine.isOld ? mine.answer : null;

  return (
    <main className="mx-auto grid min-h-dvh w-full max-w-lg content-center gap-7 px-4 py-6">
      <Meeting card={card} label="Invitation to a video call">
        {card.repeats && (
          <p className="text-(--cal-dim)">
            {REPEAT_LABELS[card.repeats.every]}. Your answer is for all dates.
          </p>
        )}
      </Meeting>
      {isAnswered ? (
        <div className="space-y-4">
          <div role="status" className="space-y-1">
            <Heading>{answerTitle(mine)}</Heading>
            <p className="text-(--cal-dim)">
              The team can see your answer. {keptFor(card)}
            </p>
          </div>
          <Button className="h-11!" onClick={() => setChanging(true)}>
            Change my answer
          </Button>
        </div>
      ) : (
        <form
          noValidate
          className="space-y-4"
          // The Enter key can't know which of the three they mean.
          onSubmit={(event: FormEvent) => event.preventDefault()}
        >
          {mine?.isOld && (
            <div role="status">
              <Heading>{answerTitle(mine)}</Heading>
            </div>
          )}
          <Field label="Your name">
            <Input
              ref={field}
              required
              maxLength={40}
              autoComplete="name"
              enterKeyHint="done"
              aria-invalid={nameMissing || undefined}
              aria-describedby="guest-name-problem"
              value={name}
              onChange={(change) => {
                setName(change.target.value);
                setNameMissing(false);
              }}
              className="h-12! border-(--cal-dim)! text-base!"
            />
          </Field>
          <fieldset>
            <legend
              className={mine?.isOld ? "sr-only" : "mb-1.5 text-sm font-medium"}
            >
              Are you coming?
            </legend>
            <div className="grid grid-cols-3 gap-2">
              {ANSWERS.map((answer) => (
                <Button
                  key={answer}
                  variant={
                    before === answer
                      ? "soft"
                      : before || answer !== "YES"
                        ? "outline"
                        : "primary"
                  }
                  className="h-12! px-2! text-base!"
                  // Where the button was that brought them here.
                  autoFocus={isChanging && before === answer}
                  aria-pressed={before ? before === answer : undefined}
                  aria-disabled={asking}
                  onClick={() => void say(answer)}
                >
                  {asking && pressed === answer
                    ? "Sending…"
                    : ANSWER_LABELS[answer]}
                </Button>
              ))}
            </div>
          </fieldset>
          <div id="guest-name-problem">
            {problem && <Notice>{problem}</Notice>}
          </div>
          <p className="text-sm text-(--cal-dim)">
            You need no account. Only the team sees your name and your answer.{" "}
            {keptFor(card)}
          </p>
        </form>
      )}
      {mine?.answer !== "NO" && (
        <>
          <OwnCalendar card={card} url={url} isMoved={isMoved} />
          <p className="flex gap-3">
            <Icon name="clock" className="mt-0.5 text-xl text-(--cal-dim)" />
            {opens(card)}
          </p>
        </>
      )}
    </main>
  );
}
