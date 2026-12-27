import type { Message, MessagePart } from "./types";

export type QuestionPart = Extract<MessagePart, { type: "question" }>;

export interface AnswerInput {
  option?: unknown;
  options?: unknown;
  text?: unknown;
}

export const SOMETHING_ELSE = "Something else";

export const letterOf = (index: number) => String.fromCharCode(65 + index);

export const isSomethingElse = (option: string) => option.trim().toLowerCase() === SOMETHING_ELSE.toLowerCase();

export const isCardAnswer = (m: Message) => m.parts.some((p) => p.type === "answer");

export function chosenOptions(part: QuestionPart): number[] {
  if (part.answeredOptions) return part.answeredOptions;
  return part.answered !== undefined && part.answered >= 0 ? [part.answered] : [];
}

export function customAnswerIndex(part: QuestionPart): number {
  const other = part.options.findIndex(isSomethingElse);
  return other >= 0 ? other : part.options.length;
}

export function cardAnswer(part: QuestionPart, input: AnswerInput): { fields: Partial<QuestionPart>; text: string } | null {
  const describe = (i: number) => `${letterOf(i)}. ${part.options[i]}`;
  const text = typeof input.text === "string" ? input.text.trim() : "";
  if (text) {
    const other = part.options.findIndex(isSomethingElse);
    return { fields: { answered: -1, customAnswer: text }, text: other >= 0 ? `${describe(other)}: ${text}` : text };
  }
  const isOption = (i: unknown): i is number => Number.isInteger(i) && (i as number) >= 0 && (i as number) < part.options.length;
  if (part.multi) {
    if (!Array.isArray(input.options) || !input.options.length || !input.options.every(isOption)) return null;
    const picked = [...new Set(input.options)].sort((a, b) => a - b);
    return { fields: { answered: -1, answeredOptions: picked }, text: picked.map(describe).join("\n") };
  }
  if (!isOption(input.option)) return null;
  return { fields: { answered: input.option }, text: describe(input.option) };
}

export function isSameAnswer(part: QuestionPart, input: AnswerInput) {
  const answer = cardAnswer(part, input);
  return !!answer && Object.entries(answer.fields).every(([key, value]) => JSON.stringify(part[key as keyof QuestionPart]) === JSON.stringify(value));
}

export function openQuestion(messages: Message[], taken?: (message: Message, index: number) => boolean): { message: Message; index: number } | null {
  const isOpen = (m: Message) => (p: MessagePart, i: number) => p.type === "question" && p.answered === undefined && !taken?.(m, i);
  const message = messages.findLast((m) => m.parts.some(isOpen(m)));
  return message ? { message, index: message.parts.findIndex(isOpen(message)) } : null;
}
