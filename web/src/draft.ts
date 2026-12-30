import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { askedTogether, isOpen, type openQuestion } from "../../shared/questions";

export type Card = ReturnType<typeof openQuestion>;
export type Target = { messageId: string; index: number } | null;
export type Draft = { text: string; target?: Target; toChat: boolean };

const EMPTY: Draft = { text: "", target: null, toChat: false };

export const useDrafts = create<Record<string, Draft>>()(persist(() => ({}), { name: "drafts", storage: createJSONStorage(() => sessionStorage) }));

export const draftOf = (threadId: string) => useDrafts.getState()[threadId] ?? EMPTY;

export const saveDraft = (threadId: string, draft: Draft) => useDrafts.setState({ [threadId]: draft.text ? draft : EMPTY });

export const targetOf = (card: Card): Target => card && { messageId: card.message.id, index: card.index };

export function joinDrafts(failed: Draft, newer: Draft): Draft {
  if (!failed.text || !newer.text) return failed.text ? failed : newer;
  const bothMessages = failed.target === null && newer.target === null;
  return { text: `${failed.text}\n${newer.text}`, target: bothMessages ? null : undefined, toChat: bothMessages };
}

export function checkDraft({ target, toChat }: Draft, card: Card, answering: boolean): { send: boolean; now: Card } {
  if (!card) return { send: target === null, now: null };
  const { message } = card;
  const open = askedTogether(message.parts, card.index).find((q) => q.index >= card.index && isOpen(q.part));
  const now = { message, index: open?.index ?? card.index };
  const same = target?.messageId === message.id && target.index === now.index;
  return { send: same && (!answering || (!!open && !toChat)), now };
}
