import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { type Asked, askedTogether, isOpen } from "../../shared/questions";
import type { Message } from "../../shared/types";
import { api } from "./api";

export type Choice = { option?: number; options?: number[]; text?: string };

type Steps = { shown?: number; picks: Record<number, Choice | undefined>; sending?: boolean; sent?: boolean };
type AllSteps = Record<string, Steps>;

const START: Steps = { picks: {} };

const withoutSending = (all: AllSteps): AllSteps => Object.fromEntries(Object.entries(all).map(([setId, steps]) => [setId, { ...steps, sending: false }]));

export const useSteps = create<AllSteps>()(persist(() => ({}), { name: "question-steps", storage: createJSONStorage(() => sessionStorage), partialize: withoutSending }));

export const stepsOf = (all: AllSteps, setId = "") => all[setId] ?? START;

const change = (setId: string, next: Partial<Steps>) => useSteps.setState((all) => ({ [setId]: { ...stepsOf(all, setId), ...next } }));

export const showStep = (setId: string, shown: number) => change(setId, { shown });

export function stayOn(message: Message, index: number) {
  const setId = askedTogether(message.parts, index)[0]?.part.setId;
  if (setId) showStep(setId, index);
}

export const pickAnswer = (setId: string, index: number, pick: Choice) => change(setId, { picks: { ...stepsOf(useSteps.getState(), setId).picks, [index]: pick } });

export function shownStep(set: Asked[], steps: Steps) {
  const shown = set.findIndex((q) => q.index === steps.shown);
  return shown >= 0 ? shown : Math.max(0, set.findIndex((q) => isOpen(q.part)));
}

export function questionToAnswer(all: AllSteps, message: Message, index: number) {
  const set = askedTogether(message.parts, index);
  const steps = stepsOf(all, set[0]?.part.setId);
  return steps.sending ? null : (set[shownStep(set, steps)]?.index ?? null);
}

export function leaveAnswered(message: Message, index: number) {
  const set = askedTogether(message.parts, index);
  const rest = set.slice(set.findIndex((q) => q.index === index));
  const setId = rest[0]?.part.setId;
  if (!setId || isOpen(rest[0]!.part)) return false;
  const next = rest.find((q) => isOpen(q.part));
  if (next) showStep(setId, next.index);
  return true;
}

export function finishedElsewhere(setId: string) {
  const { sending, sent } = stepsOf(useSteps.getState(), setId);
  return !sending && !sent;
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
  await api
    .post(path, body)
    .then(() => change(setId, { sent: true }))
    .finally(() => change(setId, { sending: false }));
}
