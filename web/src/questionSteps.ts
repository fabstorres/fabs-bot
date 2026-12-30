import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { type Asked, askedTogether, isOpen, openQuestion } from "../../shared/questions";
import type { Message } from "../../shared/types";
import { api } from "./api";
import type { Card, Target } from "./draft";

export type Choice = { option?: number; options?: number[]; text?: string };

type Steps = { shown?: number; picks: Record<number, Choice | undefined>; sending?: boolean };
type AllSteps = Record<string, Steps>;

const START: Steps = { picks: {} };

const withoutSending = (all: AllSteps): AllSteps => Object.fromEntries(Object.entries(all).map(([setId, steps]) => [setId, { ...steps, sending: false }]));

export const useSteps = create<AllSteps>()(persist(() => ({}), { name: "question-steps", storage: createJSONStorage(() => sessionStorage), partialize: withoutSending }));

export const stepsOf = (all: AllSteps, setId = "") => all[setId] ?? START;

const change = (setId: string, next: Partial<Steps>) => useSteps.setState((all) => ({ [setId]: { ...stepsOf(all, setId), ...next } }));

export const showStep = (setId: string, shown: number) => change(setId, { shown });

export const pickAnswer = (setId: string, index: number, pick: Choice) => change(setId, { picks: { ...stepsOf(useSteps.getState(), setId).picks, [index]: pick } });

export function shownStep(set: Asked[], steps: Steps) {
  const shown = set.findIndex((q) => q.index === steps.shown);
  return shown >= 0 ? shown : Math.max(0, set.findIndex((q) => isOpen(q.part)));
}

export function cardInBox(all: AllSteps, messages: Message[], selected: Target): Card {
  const message = messages.find((m) => m.id === selected?.messageId);
  const picked = message && selected && askedTogether(message.parts, selected.index).some((q) => isOpen(q.part)) ? { message, index: selected.index } : null;
  const card = picked ?? openQuestion(messages);
  if (!card) return null;
  const set = askedTogether(card.message.parts, card.index);
  const steps = stepsOf(all, set[0]?.part.setId);
  return steps.sending ? null : { message: card.message, index: set[shownStep(set, steps)]!.index };
}

export async function answerStep(message: Message, setId: string, index: number, pick?: Choice) {
  const set = askedTogether(message.parts, index);
  const picks = { ...stepsOf(useSteps.getState(), setId).picks, [index]: pick };
  const next = set[set.findIndex((q) => q.index === index) + 1];
  if (next) return change(setId, { picks, shown: next.index });
  change(setId, { picks });
  const answers = set.filter((q) => isOpen(q.part)).map((q) => ({ partIndex: q.index, ...(picks[q.index] ?? { skip: true }) }));
  await send(setId, `/api/messages/${message.id}/answer`, { answers });
}

export const closeSet = (message: Message, setId: string, index: number) => send(setId, `/api/messages/${message.id}/close`, { partIndex: index });

async function send(setId: string, path: string, body: unknown) {
  change(setId, { sending: true });
  await api.post(path, body).finally(() => change(setId, { sending: false }));
}
