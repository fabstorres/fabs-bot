import { useState } from "react";
import { hideDeleted, splitMentions } from "../../../shared/mentions";
import { chosenOptions, customAnswerIndex, isSomethingElse, letterOf, type QuestionPart } from "../../../shared/questions";
import type { Bot, Message } from "../../../shared/types";
import { api } from "../api";
import { isConnected, openDirect, useStore } from "../store";
import { MentionChip } from "./MentionChip";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function QuestionCard({
  part,
  index,
  message,
  bots,
  onSelectOther,
}: {
  part: QuestionPart;
  index: number;
  message: Message;
  bots: Bot[];
  onSelectOther?: (messageId: string, index: number) => void;
}) {
  const online = useStore(isConnected);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<number[]>([]);
  const answered = part.answered !== undefined;

  async function answer(input: { option?: number; options?: number[] }) {
    setBusy(true);
    await api.post(`/api/messages/${message.id}/answer`, { partIndex: index, ...input }).finally(() => setBusy(false));
  }

  function choose(option: number, button: HTMLElement) {
    if (isSomethingElse(part.options[option]!)) {
      onSelectOther?.(message.id, index);
      return focusComposer(button);
    }
    if (!part.multi) return void answer({ option });
    setPicked(picked.includes(option) ? picked.filter((i) => i !== option) : [...picked, option]);
  }

  const chosen = chosenOptions(part).map((i) => ({ index: i, text: part.options[i] ?? "", custom: false }));
  if (part.customAnswer) chosen.push({ index: customAnswerIndex(part), text: part.customAnswer, custom: true });

  return (
    <div className="w-full max-w-md rounded-3xl border bg-background p-4" role="group" aria-label={`Question: ${part.question}`}>
      <div className={cn("font-medium", answered && "font-normal text-muted-foreground")}>{part.question}</div>
      {part.multi && <div className="text-sm text-muted-foreground">Choose all that apply</div>}
      {answered ? (
        chosen.length > 0 && (
          <ul className="mt-3 flex flex-col gap-2" aria-label="Your answer">
            {chosen.map((c) => (
              <li key={c.index} className="flex items-start gap-3">
                <LetterBadge index={c.index} on />
                <span className="flex-1 whitespace-pre-wrap">{c.custom ? <AnswerText text={c.text} bots={bots} /> : c.text}</span>
              </li>
            ))}
          </ul>
        )
      ) : (
        <div className="mt-3 flex flex-col gap-1.5">
          {part.options.map((o, i) => {
            const other = isSomethingElse(o);
            const on = picked.includes(i);
            return (
              <button
                key={i}
                disabled={busy || !online}
                aria-pressed={part.multi && !other ? on : undefined}
                className={cn(
                  "flex items-center gap-3 rounded-2xl bg-muted px-3 py-2.5 text-left transition-colors enabled:hover:bg-accent disabled:pointer-events-none disabled:opacity-50",
                  other && "text-muted-foreground",
                )}
                onClick={(e) => choose(i, e.currentTarget)}
              >
                <LetterBadge index={i} on={on} />
                <span className="flex-1">{o}</span>
              </button>
            );
          })}
        </div>
      )}
      {part.multi && !answered && (
        <div className="mt-3 flex justify-end">
          <Button className="rounded-full" disabled={!picked.length || busy || !online} onClick={() => answer({ options: picked })}>
            Done
          </Button>
        </div>
      )}
    </div>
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
    <span className={cn("grid size-6 flex-none place-items-center rounded-md text-xs font-semibold", on ? "bg-blue-600 text-white dark:bg-blue-500" : "bg-black/8 dark:bg-white/10")}>
      {letterOf(index)}
    </span>
  );
}

function focusComposer(from: HTMLElement) {
  from.closest("[data-thread-id]")?.querySelector<HTMLElement>('[contenteditable][aria-label="Message"]')?.focus();
}
