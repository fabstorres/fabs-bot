import { useRef, useState } from "react";
import { X } from "lucide-react";
import { flushSync } from "react-dom";
import { hideDeleted, readable, splitMentions } from "../../../shared/mentions";
import {
  type Asked,
  askedTogether,
  cardAnswer,
  chosenOptions,
  customAnswerIndex,
  isOpen,
  isSomethingElse,
  letterOf,
  type QuestionPart,
  SKIPPED,
  SOMETHING_ELSE,
} from "../../../shared/questions";
import type { Bot, Message } from "../../../shared/types";
import { api } from "../api";
import { answerStep, type Choice, closeSet, pickAnswer, showStep, shownStep, stepsOf, useSteps } from "../questionSteps";
import { isConnected, openDirect, useStore } from "../store";
import { MentionChip } from "./MentionChip";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const CARD = "w-full max-w-md rounded-3xl border bg-background p-4";

type SelectOther = (messageId: string, index: number) => void;

export function QuestionCard({ part, index, message, bots, onSelectOther }: { part: QuestionPart; index: number; message: Message; bots: Bot[]; onSelectOther?: SelectOther }) {
  if (!part.setId) return <SingleQuestion part={part} index={index} message={message} bots={bots} onSelectOther={onSelectOther} />;
  return <QuestionSteps setId={part.setId} set={askedTogether(message.parts, index)} message={message} bots={bots} onSelectOther={onSelectOther} />;
}

function SingleQuestion({ part, index, message, bots, onSelectOther }: { part: QuestionPart; index: number; message: Message; bots: Bot[]; onSelectOther?: SelectOther }) {
  const online = useStore(isConnected);
  const [busy, setBusy] = useState(false);
  const [pick, setPick] = useState<Choice>({});
  const disabled = busy || !online;

  async function answer(input: Choice) {
    setBusy(true);
    await api.post(`/api/messages/${message.id}/answer`, { partIndex: index, ...input }).finally(() => setBusy(false));
  }

  return (
    <div className={CARD} role="group" aria-label={`Question: ${part.question}`}>
      <Question part={part} pick={pick} disabled={disabled} bots={bots} onPick={part.multi ? setPick : answer} onSomethingElse={() => onSelectOther?.(message.id, index)} />
      {part.multi && isOpen(part) && (
        <div className="mt-3 flex justify-end">
          <Button className="rounded-full" disabled={disabled || !cardAnswer(part, pick)} onClick={() => answer(pick)}>
            Done
          </Button>
        </div>
      )}
    </div>
  );
}

function QuestionSteps({ setId, set, message, bots, onSelectOther }: { setId: string; set: Asked[]; message: Message; bots: Bot[]; onSelectOther?: SelectOther }) {
  const online = useStore(isConnected);
  const steps = useSteps((all) => stepsOf(all, setId));
  const [seen, setSeen] = useState(0);
  const card = useRef<HTMLDivElement>(null);
  const open = set.some((q) => isOpen(q.part));
  const at = open ? shownStep(set, steps) : seen;
  const { part, index } = set[at]!;
  const pick = steps.picks[index];
  const last = at === set.length - 1;
  const disabled = steps.sending || !online;

  function move(change: () => void) {
    flushSync(change);
    card.current?.focus({ preventScroll: true });
  }

  const goTo = (step: number) => move(() => (open ? showStep(setId, set[step]!.index) : setSeen(step)));
  const goOn = (picked?: Choice) => move(() => void answerStep(message, setId, index, picked));

  return (
    <div ref={card} tabIndex={-1} className={cn(CARD, "relative outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50")} role="group" aria-label={`Question: ${part.question}`}>
      <div className="grid grid-cols-1">
        {set.map((q, i) => (
          <div key={q.index} className={cn("col-start-1 row-start-1", i !== at && "invisible")}>
            <Question
              part={q.part}
              pick={steps.picks[q.index]}
              disabled={disabled}
              closable={open}
              bots={bots}
              onPick={(picked) => pickAnswer(setId, q.index, picked)}
              onSomethingElse={() => onSelectOther?.(message.id, q.index)}
            />
          </div>
        ))}
      </div>
      <div className="mt-4 flex items-center gap-2">
        <div className="mr-auto flex gap-2 pl-1" role="img" aria-label={`Question ${at + 1} of ${set.length}`}>
          {set.map((q, i) => (
            <span key={q.index} className={cn("size-2 rounded-full", i === at ? "bg-muted-foreground" : "bg-muted-foreground/30")} />
          ))}
        </div>
        {(at > 0 || !open) && (
          <Button variant="secondary" className="rounded-full" disabled={at === 0 || steps.sending} onClick={() => goTo(at - 1)}>
            Back
          </Button>
        )}
        {isOpen(part) && (
          <Button variant="secondary" className="rounded-full" disabled={disabled} onClick={() => goOn()}>
            Skip
          </Button>
        )}
        {open ? (
          <Button className="rounded-full" disabled={disabled || (isOpen(part) && !cardAnswer(part, pick ?? {}))} onClick={() => goOn(pick)}>
            {last ? "Done" : "Next"}
          </Button>
        ) : (
          <Button variant="secondary" className="rounded-full" disabled={last} onClick={() => goTo(at + 1)}>
            Next
          </Button>
        )}
      </div>
      {open && (
        <Button
          variant="ghost"
          size="icon-sm"
          className="absolute top-2.5 right-2.5 rounded-full text-muted-foreground"
          aria-label="Close questions"
          disabled={disabled}
          onClick={(e) => {
            focusComposer(e.currentTarget);
            void closeSet(message, setId, index);
          }}
        >
          <X />
        </Button>
      )}
    </div>
  );
}

function Question({
  part,
  pick = {},
  disabled,
  closable,
  bots,
  onPick,
  onSomethingElse,
}: {
  part: QuestionPart;
  pick?: Choice;
  disabled: boolean;
  closable?: boolean;
  bots: Bot[];
  onPick(pick: Choice): void;
  onSomethingElse(): void;
}) {
  const open = isOpen(part);
  const typedAt = customAnswerIndex(part);
  const options = pick.text && typedAt === part.options.length ? [...part.options, SOMETHING_ELSE] : part.options;

  function choose(option: number, button: HTMLElement) {
    if (isSomethingElse(options[option]!)) {
      onSomethingElse();
      return focusComposer(button);
    }
    if (!part.multi) return onPick({ option });
    const before = pick.options ?? [];
    onPick({ options: before.includes(option) ? before.filter((i) => i !== option) : [...before, option] });
  }

  return (
    <>
      <div className={cn("font-semibold wrap-anywhere", !open && "text-muted-foreground", closable && "pr-8")}>{part.question}</div>
      {part.multi && <div className="text-sm text-muted-foreground">Choose all that apply</div>}
      {!open && <Answer part={part} bots={bots} />}
      {open && (
        <div className="mt-2 flex flex-col gap-0.5">
          {options.map((o, i) => {
            const typed = i === typedAt && pick.text;
            const other = isSomethingElse(o) && !typed;
            const on = !!typed || pick.option === i || !!pick.options?.includes(i);
            return (
              <button
                key={i}
                disabled={disabled}
                aria-pressed={(part.multi || part.setId) && !other ? on : undefined}
                className={cn(
                  "-mx-2 flex items-center gap-3 rounded-xl px-2 py-1.5 text-left transition-colors enabled:hover:bg-muted disabled:pointer-events-none disabled:opacity-50",
                  other && "text-muted-foreground",
                )}
                onClick={(e) => choose(i, e.currentTarget)}
              >
                <LetterBadge index={i} on={on} />
                <span className="min-w-0 flex-1 wrap-anywhere">{typed ? readable(typed, bots) : o}</span>
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}

function Answer({ part, bots }: { part: QuestionPart; bots: Bot[] }) {
  const chosen = chosenOptions(part).map((i) => ({ index: i, text: part.options[i] ?? "", custom: false }));
  if (part.customAnswer) chosen.push({ index: customAnswerIndex(part), text: part.customAnswer, custom: true });
  if (!chosen.length) return part.setId ? <p className="mt-3">{SKIPPED}</p> : null;
  return (
    <ul className="mt-3 flex flex-col gap-2" aria-label="Your answer">
      {chosen.map((c) => (
        <li key={c.index} className="flex items-start gap-3">
          <LetterBadge index={c.index} on />
          <span className="min-w-0 flex-1 whitespace-pre-wrap wrap-anywhere">{c.custom ? <AnswerText text={c.text} bots={bots} /> : c.text}</span>
        </li>
      ))}
    </ul>
  );
}

function AnswerText({ text, bots }: { text: string; bots: Bot[] }) {
  return (
    <>
      {splitMentions(text, bots).map((p, i) =>
        typeof p === "string" ? (
          <span key={i}>{hideDeleted(p)}</span>
        ) : (
          <MentionChip key={i} bot={p.bot} onClick={() => void openDirect(p.bot.id)} />
        ),
      )}
    </>
  );
}

function LetterBadge({ index, on }: { index: number; on: boolean }) {
  return (
    <span className={cn("grid size-6 flex-none place-items-center rounded-[6px] text-xs font-semibold", on ? "bg-blue-600 text-white dark:bg-blue-500" : "bg-black/8 dark:bg-white/10")}>
      {letterOf(index)}
    </span>
  );
}

function focusComposer(from: HTMLElement) {
  from.closest("[data-thread-id]")?.querySelector<HTMLElement>('[contenteditable][aria-label="Message"]')?.focus();
}
