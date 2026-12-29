import { useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { chosenOptions, customAnswerIndex, isSomethingElse, letterOf, type QuestionPart } from "../../../../shared/questions";
import type { Message } from "../../../../shared/types";
import { ALREADY_ANSWERED, answer, takenOf, useChat, useReady } from "@/chat";
import { Mentions } from "@/components/Markdown";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useStore } from "@/store";
import { cn } from "@/lib/utils";

function Letter({ index, on, label }: { index: number; on: boolean; label?: string }) {
  return (
    <View className={cn("size-6 items-center justify-center rounded-md", on ? "bg-blue-600 dark:bg-blue-500" : "bg-secondary")}>
      <Text accessibilityLabel={label} maxFontSizeMultiplier={1.4} className={cn("text-xs font-semibold", on ? "text-white" : "text-muted-foreground")}>
        {letterOf(index)}
      </Text>
    </View>
  );
}

export function QuestionCard({ part, index, message, onSomethingElse }: { part: QuestionPart; index: number; message: Message; onSomethingElse(messageId: string, partIndex: number): void }) {
  const bots = useStore((s) => s.bots);
  const ready = useReady(message.threadId);
  const taken = useChat((s) => takenOf(s, message.threadId).some((c) => c.messageId === message.id && c.partIndex === index));
  const [picked, setPicked] = useState<number[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const answering = useRef(false);
  const answered = part.answered !== undefined;
  const options = Array.isArray(part.options) ? part.options : [];
  const shownProblem = answered && problem !== ALREADY_ANSWERED ? null : problem;

  const submit = async (input: { option?: number; options?: number[] }) => {
    if (answering.current) return;
    answering.current = true;
    const result = await answer(message, index, input);
    answering.current = false;
    setProblem(result);
  };

  const choose = (i: number) => {
    if (isSomethingElse(options[i]!)) return onSomethingElse(message.id, index);
    if (!part.multi) return void submit({ option: i });
    setPicked(picked.includes(i) ? picked.filter((x) => x !== i) : [...picked, i]);
  };

  const chosen = chosenOptions(part).map((i) => ({ index: i, text: options[i] ?? "", custom: false }));
  if (part.customAnswer) chosen.push({ index: customAnswerIndex(part), text: part.customAnswer, custom: true });
  const disabled = taken || !ready;

  return (
    <View className="w-full max-w-[340px] rounded-3xl border border-border bg-background p-4">
      <Text selectable className={cn("text-base font-medium", answered && "font-normal text-muted-foreground")}>
        {part.question}
      </Text>
      {part.multi && !answered && <Text className="text-sm text-muted-foreground">Choose all that apply</Text>}
      {answered ? (
        chosen.length > 0 && (
          <View className="mt-3 gap-2">
            {chosen.map((c) => (
              <View key={c.index} className="flex-row items-start gap-3">
                <Letter index={c.index} on label={`Your answer, ${letterOf(c.index)}`} />
                <Text selectable className="flex-1 text-base">
                  {c.custom ? <Mentions text={c.text} bots={bots} /> : c.text}
                </Text>
              </View>
            ))}
          </View>
        )
      ) : (
        <View className={cn("mt-3 overflow-hidden rounded-2xl border border-border", disabled && "opacity-50")}>
          {options.map((o, i) => {
            const other = isSomethingElse(o);
            const on = picked.includes(i);
            return (
              <Pressable
                key={i}
                accessibilityRole="button"
                accessibilityLabel={`${letterOf(i)} ${o}`}
                accessibilityState={{ disabled, selected: part.multi && !other ? on : undefined }}
                disabled={disabled}
                onPress={() => choose(i)}
                className={cn("flex-row items-center gap-3 px-3 py-3 active:bg-accent", i > 0 && "border-t border-border")}
              >
                <Letter index={i} on={on} />
                <Text className={cn("flex-1 text-base", other && "text-muted-foreground")}>{o}</Text>
              </Pressable>
            );
          })}
        </View>
      )}
      {part.multi && !answered && (
        <View className="mt-3 flex-row justify-end">
          <Button disabled={!picked.length || disabled} onPress={() => void submit({ options: picked })} className="rounded-full px-5">
            <Text>Done</Text>
          </Button>
        </View>
      )}
      {shownProblem && (
        <Text role="alert" className="mt-2 text-sm text-failing">
          {shownProblem}
        </Text>
      )}
    </View>
  );
}
