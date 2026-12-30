import type { Message, MessagePart } from "./types";

export type QuestionPart = Extract<MessagePart, { type: "question" }>;

export interface AnswerInput {
  option?: unknown;
  options?: unknown;
  text?: unknown;
  skip?: unknown;
}

export interface Asked {
  part: QuestionPart;
  index: number;
}

export const SKIPPED = "Skipped";

export const SOMETHING_ELSE = "Something else";

export const letterOf = (index: number) => String.fromCharCode(65 + index);

export const isSomethingElse = (option: string) => option.trim().toLowerCase() === SOMETHING_ELSE.toLowerCase();

export const isCardAnswer = (m: Message) => m.parts.some((p) => p.type === "answer");

export const isOpen = (part: QuestionPart) => part.answered === undefined;

export function askedTogether(parts: MessagePart[], index: number): Asked[] {
  const questions = parts.flatMap((part, i) => (part.type === "question" ? [{ part, index: i }] : []));
  const asked = questions.filter((q) => q.index === index);
  const setId = asked[0]?.part.setId;
  return setId ? questions.filter((q) => q.part.setId === setId) : asked;
}

export function chosenOptions(part: QuestionPart): number[] {
  if (part.answeredOptions) return part.answeredOptions;
  return part.answered !== undefined && part.answered >= 0 ? [part.answered] : [];
}

export function customAnswerIndex(part: QuestionPart): number {
  const other = part.options.findIndex(isSomethingElse);
  return other >= 0 ? other : part.options.length;
}

export function answerText(part: QuestionPart): string {
  const describe = (i: number) => `${letterOf(i)}. ${part.options[i]}`;
  if (!part.customAnswer) return chosenOptions(part).map(describe).join("\n") || SKIPPED;
  const other = part.options.findIndex(isSomethingElse);
  return other >= 0 ? `${describe(other)}: ${part.customAnswer}` : part.customAnswer;
}

export const answersText = (asked: Asked[]) =>
  asked.map(({ part }, i) => (asked.length > 1 ? `${i + 1}. ${part.question}\n${answerText(part)}` : answerText(part))).join("\n\n");

export function cardAnswer(part: QuestionPart, input: AnswerInput): { fields: Partial<QuestionPart>; text: string } | null {
  const settle = (fields: Partial<QuestionPart>) => ({ fields, text: answerText({ ...part, ...fields }) });
  const text = typeof input.text === "string" ? input.text.trim() : "";
  if (text) return settle({ answered: -1, customAnswer: text });
  if (input.skip === true) return settle({ answered: -1 });
  const isOption = (i: unknown): i is number => Number.isInteger(i) && (i as number) >= 0 && (i as number) < part.options.length;
  if (part.multi) {
    if (!Array.isArray(input.options) || !input.options.length || !input.options.every(isOption)) return null;
    const picked = [...new Set(input.options)].sort((a, b) => a - b);
    return settle({ answered: -1, answeredOptions: picked });
  }
  if (!isOption(input.option)) return null;
  return settle({ answered: input.option });
}

export function isSameAnswer(part: QuestionPart, input: AnswerInput) {
  const answer = cardAnswer(part, input);
  const kept = ["answered", "answeredOptions", "customAnswer"] as const;
  return !!answer && kept.every((key) => JSON.stringify(part[key]) === JSON.stringify(answer.fields[key]));
}

export function openQuestion(messages: Message[], taken?: (message: Message, index: number) => boolean): { message: Message; index: number } | null {
  const isOpen = (m: Message) => (p: MessagePart, i: number) => p.type === "question" && p.answered === undefined && !taken?.(m, i);
  const message = messages.findLast((m) => m.parts.some(isOpen(m)));
  return message ? { message, index: message.parts.findIndex(isOpen(message)) } : null;
}
