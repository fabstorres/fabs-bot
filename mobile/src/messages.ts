import type { Message } from "../../shared/types";

export const PAGE_SIZE = 50;

export interface Window {
  messages: Message[];
  start: boolean;
  loaded: boolean;
  stale: boolean;
  liveAt: Record<string, number>;
}

export const EMPTY_WINDOW: Window = { messages: [], start: false, loaded: false, stale: false, liveAt: {} };

const NONE: ReadonlySet<string> = new Set();

const bySeq = (a: Message, b: Message) => a.seq - b.seq || a.createdAt - b.createdAt;

const keepLiveAt = (liveAt: Record<string, number>, messages: Message[]) =>
  Object.fromEntries(messages.flatMap((m) => (liveAt[m.id] === undefined ? [] : [[m.id, liveAt[m.id]!]])));

export function upsertLive(w: Window, message: Message, at: number): Window {
  const i = w.messages.findIndex((m) => m.id === message.id);
  if (i < 0 && w.loaded && !w.start && message.seq < (w.messages[0]?.seq ?? Number.NEGATIVE_INFINITY)) return w;
  const messages = i < 0 ? [...w.messages, message].sort(bySeq) : w.messages.map((m, j) => (j === i ? message : m));
  return { ...w, messages, liveAt: { ...w.liveAt, [message.id]: at } };
}

export function removeMessage(w: Window, id: string): Window {
  return { ...w, messages: w.messages.filter((m) => m.id !== id) };
}

export function mergeNewest(w: Window, page: Message[], startedAt: number, size = PAGE_SIZE, gone = NONE): Window {
  const full = page.length >= size;
  const shown = page.filter((m) => !gone.has(m.id));
  const inPage = new Set(shown.map((m) => m.id));
  const oldest = page[0]?.seq ?? Number.POSITIVE_INFINITY;
  const newer = (m: Message) => (w.liveAt[m.id] ?? -1) > startedAt;
  const overlaps = w.loaded && !w.stale && w.messages.some((m) => !newer(m) && inPage.has(m.id));
  const kept = w.messages.filter((m) => !gone.has(m.id) && (full && m.seq < oldest ? overlaps : newer(m)));
  const keptIds = new Set(kept.map((m) => m.id));
  const messages = [...kept, ...shown.filter((m) => !keptIds.has(m.id))].sort(bySeq);
  return { messages, start: !full || (overlaps && w.start), loaded: true, stale: false, liveAt: keepLiveAt(w.liveAt, messages) };
}

export function mergeOlder(w: Window, page: Message[], size = PAGE_SIZE, gone = NONE, edits: Readonly<Record<string, Message>> = {}): Window {
  const have = new Set(w.messages.map((m) => m.id));
  const older = page.filter((m) => !have.has(m.id) && !gone.has(m.id)).map((m) => edits[m.id] ?? m);
  return { ...w, messages: [...older, ...w.messages].sort(bySeq), start: page.length < size };
}
