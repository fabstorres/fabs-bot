import { create } from "zustand";
import { type Asked, askedTogether, isOpen } from "../../shared/questions";
import type { Message } from "../../shared/types";
import { api } from "./api";

export type Choice = { option?: number; options?: number[]; text?: string };

type Steps = { shown?: number; picks: Record<number, Choice | undefined>; sending?: boolean };
type AllSteps = Record<string, Steps>;

const START: Steps = { picks: {} };

export const useSteps = create<AllSteps>(() => ({}));

export const stepsOf = (all: AllSteps, setId = "") => all[setId] ?? START;

const change = (setId: string, next: Partial<Steps>) => useSteps.setState((all) => ({ [setId]: { ...stepsOf(all, setId), ...next } }));

export const showStep = (setId: string, shown: number) => change(setId, { shown });

export const pickAnswer = (setId: string, index: number, pick: Choice) => change(setId, { picks: { ...stepsOf(useSteps.getState(), setId).picks, [index]: pick } });

export function shownStep(set: Asked[], steps: Steps) {
  const shown = set.findIndex((q) => q.index === steps.shown);
  return shown >= 0 ? shown : Math.max(0, set.findIndex((q) => isOpen(q.part)));
}

export function questionToAnswer(all: AllSteps, message: Message, index: number) {
  const set = askedTogether(message.parts, index);
  const shown = set[shownStep(set, stepsOf(all, set[0]?.part.setId))];
  return shown && isOpen(shown.part) ? shown.index : null;
}

export async function answerStep(message: Message, setId: string, index: number, pick?: Choice) {
  const set = askedTogether(message.parts, index);
  const picks = { ...stepsOf(useSteps.getState(), setId).picks, [index]: pick };
  const next = set[set.findIndex((q) => q.index === index) + 1];
  if (next) return change(setId, { picks, shown: next.index });
  change(setId, { picks, sending: true });
  const answers = set.filter((q) => isOpen(q.part)).map((q) => ({ partIndex: q.index, ...(picks[q.index] ?? { skip: true }) }));
  await api.post(`/api/messages/${message.id}/answer`, { answers }).finally(() => change(setId, { sending: false }));
}
