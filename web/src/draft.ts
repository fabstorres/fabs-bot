import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { askedTogether, isOpen, type openQuestion } from "../../shared/questions";

export type Card = ReturnType<typeof openQuestion>;
export type Target = { messageId: string; index: number } | null;
type Draft = { text: string; target: Target };

const EMPTY: Draft = { text: "", target: null };

export const useDrafts = create<Record<string, Draft>>()(persist(() => ({}), { name: "drafts", storage: createJSONStorage(() => sessionStorage) }));

export const draftOf = (threadId: string) => useDrafts.getState()[threadId] ?? EMPTY;

export const saveDraft = (threadId: string, text: string, target: Target) => useDrafts.setState({ [threadId]: { text, target: text ? target : null } });

export const targetOf = (card: Card): Target => card && { messageId: card.message.id, index: card.index };

export function checkDraft(target: Target, card: Card, answering: boolean): { send: boolean; now: Card } {
  if (!card) return { send: !target, now: null };
  const { message } = card;
  const open = askedTogether(message.parts, card.index).find((q) => q.index >= card.index && isOpen(q.part));
  const now = { message, index: open?.index ?? card.index };
  const same = target?.messageId === message.id && target.index === now.index;
  return { send: same && (!!open || !answering), now };
}
