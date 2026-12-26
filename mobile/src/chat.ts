import { uuid } from "expo";
import { File } from "expo-file-system";
import { router, useFocusEffect } from "expo-router";
import { useCallback } from "react";
import { Alert, AppState } from "react-native";
import { create } from "zustand";
import { type AnswerInput, cardAnswer } from "../../shared/questions";
import type { Message, MessagePart, ServerEvent, Thread } from "../../shared/types";
import { api, ApiError } from "./api";
import { currentPairing, currentSession, newestOnly, onForget, onServerEvent } from "./connection";
import { clearFiles } from "./files";
import { EMPTY_WINDOW, mergeNewest, mergeOlder, PAGE_SIZE, removeMessage, upsertLive, type Window } from "./messages";
import type { Row } from "./rows";
import { useStore } from "./store";
import { draftCard } from "./thread";

export type Photo = { key: string; uri: string; name: string; type: string; width: number; height: number; fileId?: string };
export type Card = { messageId: string; partIndex: number };
export type Draft = { text: string; photos: Photo[]; card?: Card | null };
export type Outgoing = { id: string; text: string; photos: Photo[]; card: Card | null; problem: string | null };

interface Chat {
  windows: Record<string, Window>;
  older: Record<string, "loading" | "failed" | null>;
  loadFailed: Record<string, boolean>;
  drafts: Record<string, Draft>;
  outbox: Record<string, Outgoing[]>;
  answering: Record<string, Card[]>;
  notices: Record<string, string | null>;
}

const INITIAL: Chat = { windows: {}, older: {}, loadFailed: {}, drafts: {}, outbox: {}, answering: {}, notices: {} };

export const useChat = create<Chat>(() => INITIAL);

const set = useChat.setState;
const get = useChat.getState;

const EMPTY_DRAFT: Draft = { text: "", photos: [] };
const EMPTY_OUTBOX: Outgoing[] = [];
const UPLOAD_TIMEOUT_MS = 120_000;
const LIMIT_CHECK_TIMEOUT_MS = 30_000;
const deleted = new Set<string>();
const deletedThreads = new Set<string>();
const nextOpen = newestOnly();
const newest: Record<string, number> = {};
const held: Record<string, Record<string, Message> | undefined> = {};
let clock = 0;
let focused: string | null = null;

const active = () => AppState.currentState === "active";
const threadOf = (threadId: string) => useStore.getState().threads.find((t) => t.id === threadId);

function ready(threadId: string) {
  const w = get().windows[threadId];
  return useStore.getState().connection === "connected" && !!w?.loaded && !w.stale;
}

export function useReady(threadId: string) {
  const connected = useStore((s) => s.connection === "connected");
  const current = useChat((s) => !!s.windows[threadId]?.loaded && !s.windows[threadId]?.stale);
  return connected && current;
}

export const windowOf = (s: Chat, threadId: string) => s.windows[threadId] ?? EMPTY_WINDOW;
export const draftOf = (s: Chat, threadId: string) => s.drafts[threadId] ?? EMPTY_DRAFT;
export const outboxOf = (s: Chat, threadId: string) => s.outbox[threadId] ?? EMPTY_OUTBOX;
export const isSending = (s: Chat, threadId: string) => outboxOf(s, threadId).some((o) => !o.problem);
export const takenOf = (s: Chat, threadId: string) => [...outboxOf(s, threadId).flatMap((o) => (o.card && !o.problem ? [o.card] : [])), ...(s.answering[threadId] ?? [])];
const outgoing = (threadId: string, id: string) => outboxOf(get(), threadId).find((o) => o.id === id);

function setWindow(threadId: string, update: (w: Window) => Window) {
  const w = get().windows[threadId];
  if (w) set({ windows: { ...get().windows, [threadId]: update(w) } });
}

function updateDraft(threadId: string, update: (d: Draft) => Draft) {
  set({ drafts: { ...get().drafts, [threadId]: update(draftOf(get(), threadId)) } });
}

function updateOutbox(threadId: string, update: (list: Outgoing[]) => Outgoing[]) {
  set({ outbox: { ...get().outbox, [threadId]: update(outboxOf(get(), threadId)) } });
}

const updateOutgoing = (threadId: string, id: string, update: (o: Outgoing) => Outgoing) => outgoing(threadId, id) && updateOutbox(threadId, (list) => list.map((o) => (o.id === id ? update(o) : o)));

export const discard = (threadId: string, id: string) => outgoing(threadId, id) && updateOutbox(threadId, (list) => list.filter((o) => o.id !== id));

const setAnswering = (threadId: string, update: (list: Card[]) => Card[]) => set({ answering: { ...get().answering, [threadId]: update(get().answering[threadId] ?? []) } });

export const notice = (threadId: string, text: string | null) => set({ notices: { ...get().notices, [threadId]: text } });

export const ALREADY_ANSWERED = "This question was already answered.";
export const ANSWERED_ELSEWHERE = "Already answered on another device.";
const QUESTION_CLOSED = "This question was already answered. Try again sends it as a message.";
const CATCHING_UP = "This chat is still catching up.";
const STILL_LOADING = "Not sent: this chat is still loading. Your message is kept here.";
const PHOTO_GONE = "A photo is no longer on this iPhone. Delete this message and add the photo again.";

function markRead(threadId: string) {
  if (focused === threadId && active() && ready(threadId) && threadOf(threadId)?.unread) void api(`/api/threads/${threadId}/read`, { method: "POST" }).catch(() => null);
}

function post<T>(threadId: string, path: string, body?: unknown, timeoutMs?: number) {
  return ready(threadId) ? api<T>(path, { method: "POST", body, timeoutMs }) : Promise.reject(new ApiError(0, CATCHING_UP));
}

function delivered(o: Outgoing, m: Message) {
  if (m.id === o.id) return true;
  const part = o.card && m.id === o.card.messageId ? m.parts[o.card.partIndex] : undefined;
  return part?.type === "question" && part.customAnswer === o.text;
}

function arrived(threadId: string, messages: Message[]) {
  const list = outboxOf(get(), threadId);
  if (list.some((o) => messages.some((m) => delivered(o, m)))) updateOutbox(threadId, () => list.filter((o) => !messages.some((m) => delivered(o, m))));
}

export async function loadNewest(threadId: string) {
  const session = currentSession();
  const startedAt = ++clock;
  newest[threadId] = startedAt;
  const latest = () => session() && newest[threadId] === startedAt;
  set({ windows: { ...get().windows, [threadId]: get().windows[threadId] ?? EMPTY_WINDOW }, loadFailed: { ...get().loadFailed, [threadId]: false } });
  try {
    const page = await api<Message[]>(`/api/threads/${threadId}/messages?limit=${PAGE_SIZE}`);
    if (!latest()) return;
    setWindow(threadId, (w) => mergeNewest(w, page, startedAt, PAGE_SIZE, deleted));
    arrived(threadId, page);
    if (get().notices[threadId] === STILL_LOADING) notice(threadId, null);
    markRead(threadId);
  } catch {
    if (latest()) set({ loadFailed: { ...get().loadFailed, [threadId]: true } });
  }
}

export async function loadOlder(threadId: string) {
  const w = get().windows[threadId];
  const before = w?.messages[0]?.seq;
  if (!w?.loaded || w.start || w.stale || before === undefined || get().older[threadId] === "loading") return;
  const session = currentSession();
  const edits: Record<string, Message> = {};
  held[threadId] = edits;
  const mine = () => session() && held[threadId] === edits;
  set({ older: { ...get().older, [threadId]: "loading" } });
  try {
    const page = await api<Message[]>(`/api/threads/${threadId}/messages?limit=${PAGE_SIZE}&before=${before}`);
    if (!mine()) return;
    setWindow(threadId, (current) => (current.messages[0]?.seq === before ? mergeOlder(current, page, PAGE_SIZE, deleted, edits) : current));
    arrived(threadId, page);
    set({ older: { ...get().older, [threadId]: null } });
  } catch {
    if (mine()) set({ older: { ...get().older, [threadId]: "failed" } });
  } finally {
    if (held[threadId] === edits) held[threadId] = undefined;
  }
}

function dropDeleted() {
  const kept = <T>(byThread: Record<string, T>) => Object.fromEntries(Object.entries(byThread).filter(([threadId]) => threadOf(threadId)));
  set({ outbox: kept(get().outbox), drafts: kept(get().drafts) });
}

function applyChat(e: ServerEvent) {
  switch (e.type) {
    case "message": {
      const at = ++clock;
      const edits = held[e.message.threadId];
      if (edits) edits[e.message.id] = e.message;
      setWindow(e.message.threadId, (w) => upsertLive(w, e.message, at));
      return arrived(e.message.threadId, [e.message]);
    }
    case "message.deleted":
      deleted.add(e.messageId);
      return setWindow(e.threadId, (w) => removeMessage(w, e.messageId));
    case "thread":
      return markRead(e.thread.id);
    case "thread.deleted":
      deletedThreads.add(e.threadId);
      return dropDeleted();
    case "hello": {
      const open = focused ? get().windows[focused] : undefined;
      set({ windows: focused && open ? { [focused]: { ...open, stale: true } } : {}, older: {} });
      dropDeleted();
      if (focused) void loadNewest(focused);
      return;
    }
  }
}

onServerEvent(applyChat);

AppState.addEventListener("change", (state) => {
  if (state === "active" && focused) markRead(focused);
});

onForget(() => {
  nextOpen();
  focused = null;
  deleted.clear();
  deletedThreads.clear();
  set(INITIAL);
  clearFiles();
});

clearFiles();

export function useOpenChat(threadId: string) {
  useFocusEffect(
    useCallback(() => {
      focused = threadId;
      markRead(threadId);
      void loadNewest(threadId);
      return () => {
        if (focused === threadId) focused = null;
      };
    }, [threadId]),
  );
}

export function setText(threadId: string, text: string) {
  updateDraft(threadId, (d) => ({ ...d, text, card: text ? draftCard(windowOf(get(), threadId).messages, d, takenOf(get(), threadId)) : undefined }));
  if (get().notices[threadId]) notice(threadId, null);
}

export function pickCard(threadId: string, card: Card) {
  updateDraft(threadId, (d) => ({ ...d, card }));
  notice(threadId, null);
}

export function addPhotos(threadId: string, photos: Photo[]) {
  updateDraft(threadId, (d) => ({ ...d, photos: [...d.photos, ...photos] }));
  notice(threadId, null);
}

export function removePhoto(threadId: string, key: string) {
  updateDraft(threadId, (d) => ({ ...d, photos: d.photos.filter((p) => p.key !== key) }));
}

function uploadName(name: string) {
  const extension = /\.[a-z]+$/i.exec(name)?.[0] ?? "";
  const plain = name.slice(0, name.length - extension.length).replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return `${plain || "photo"}${extension}`;
}

async function upload(threadId: string, id: string) {
  for (const photo of outgoing(threadId, id)?.photos.filter((p) => !p.fileId) ?? []) {
    const bytes = await new File(photo.uri).bytes().catch(() => null);
    if (!outgoing(threadId, id)) return;
    if (!bytes) throw new ApiError(0, PHOTO_GONE);
    const form = new FormData();
    form.append("file", { name: uploadName(photo.name), type: photo.type, bytes: () => bytes });
    const [file] = await api<{ fileId: string }[]>("/api/upload", { method: "POST", form, timeoutMs: UPLOAD_TIMEOUT_MS });
    if (!file) throw new ApiError(0, "The photo didn't upload.");
    updateOutgoing(threadId, id, (o) => ({ ...o, photos: o.photos.map((p) => (p.key === photo.key ? { ...p, fileId: file.fileId } : p)) }));
  }
}

function notReady(threadId: string) {
  const connection = useStore.getState().connection;
  if (connection === "offline") return "Not sent: this iPhone is offline. Your message is kept here.";
  if (connection !== "connected") return "Not sent: still reconnecting to your PC. Your message is kept here.";
  if (!ready(threadId)) return STILL_LOADING;
  return null;
}

function showAnswer(threadId: string, card: Card, input: AnswerInput) {
  const message = windowOf(get(), threadId).messages.find((m) => m.id === card.messageId);
  const part = message?.parts[card.partIndex];
  if (!message || part?.type !== "question") return;
  const fields = cardAnswer(part, input)?.fields;
  const answered: MessagePart = { ...part, ...fields };
  if (fields) applyChat({ type: "message", message: { ...message, parts: message.parts.map((p, i) => (i === card.partIndex ? answered : p)) } });
}

async function postAnswer(threadId: string, card: Card, input: AnswerInput) {
  await post(threadId, `/api/messages/${card.messageId}/answer`, { partIndex: card.partIndex, ...input });
  showAnswer(threadId, card, input);
}

async function deliver(threadId: string, id: string) {
  try {
    await upload(threadId, id);
    const out = outgoing(threadId, id);
    if (!out) return;
    if (out.card) await postAnswer(threadId, out.card, { text: out.text });
    else await post(threadId, `/api/threads/${threadId}/messages`, { id, text: out.text, fileIds: out.photos.map((p) => p.fileId!) });
    discard(threadId, id);
  } catch (e) {
    const closed = e instanceof ApiError && e.status === 400 && !!outgoing(threadId, id)?.card;
    updateOutgoing(threadId, id, (o) => (closed ? { ...o, card: null, problem: QUESTION_CLOSED } : { ...o, problem: (e as Error).message }));
  }
}

export function send(threadId: string) {
  const draft = draftOf(get(), threadId);
  const text = draft.text.trim();
  if ((!text && !draft.photos.length) || isSending(get(), threadId)) return false;
  const problem = notReady(threadId);
  if (problem) {
    notice(threadId, problem);
    return false;
  }
  const card = draft.photos.length ? null : draftCard(windowOf(get(), threadId).messages, draft, takenOf(get(), threadId));
  const id = uuid.v4();
  set({ drafts: { ...get().drafts, [threadId]: EMPTY_DRAFT }, notices: { ...get().notices, [threadId]: null } });
  updateOutbox(threadId, (list) => [...list, { id, text, photos: draft.photos, card, problem: null }]);
  void deliver(threadId, id);
  return true;
}

export function retry(threadId: string, id: string) {
  if (isSending(get(), threadId)) return;
  updateOutgoing(threadId, id, (o) => ({ ...o, problem: null }));
  void deliver(threadId, id);
}

export async function stop(threadId: string) {
  const same = currentPairing();
  notice(threadId, null);
  await post(threadId, `/api/threads/${threadId}/stop`).catch((e: Error) => same() && notice(threadId, `Couldn't stop. ${e.message}`));
}

export async function settleLimit(message: Message, action: "continue" | "cancel") {
  const same = currentPairing();
  notice(message.threadId, null);
  await post(message.threadId, `/api/messages/${message.id}/limit`, { action }, LIMIT_CHECK_TIMEOUT_MS).catch((e: Error) => same() && notice(message.threadId, `Couldn't ${action}. ${e.message}`));
}

export async function answer(message: Message, partIndex: number, input: { option?: number; options?: number[] }) {
  const card = { messageId: message.id, partIndex };
  const { text, card: picked } = draftOf(get(), message.threadId);
  if (!text && picked?.messageId === message.id && picked.partIndex === partIndex) updateDraft(message.threadId, (d) => ({ ...d, card: undefined }));
  const same = currentPairing();
  setAnswering(message.threadId, (list) => [...list, card]);
  try {
    await postAnswer(message.threadId, card, input);
    return null;
  } catch (e) {
    return e instanceof ApiError && e.status === 400 ? ALREADY_ANSWERED : (e as Error).message;
  } finally {
    if (same()) setAnswering(message.threadId, (list) => list.filter((c) => c !== card));
  }
}

export async function decide(threadId: string, requestId: string, decision: "allow" | "deny") {
  try {
    await post(threadId, `/api/approvals/${requestId}`, { decision });
    return null;
  } catch (e) {
    return e instanceof ApiError && e.status === 409 ? ANSWERED_ELSEWHERE : (e as Error).message;
  }
}

export function openThread(threadId: string) {
  nextOpen();
  router.navigate({ pathname: "/chat/[id]", params: { id: threadId } });
}

export async function openDirect(botId: string) {
  const known = useStore.getState().threads.find((t) => t.kind === "direct" && t.memberIds.length === 1 && t.memberIds[0] === botId);
  if (known) return openThread(known.id);
  const latest = nextOpen();
  const session = currentSession();
  try {
    const thread = await api<Thread>(`/api/bots/${botId}/direct`, { method: "POST" });
    if (!latest() || deletedThreads.has(thread.id) || !(session() || threadOf(thread.id))) return;
    if (!threadOf(thread.id)) useStore.setState({ threads: [thread, ...useStore.getState().threads].sort((a, b) => b.updatedAt - a.updatedAt) });
    openThread(thread.id);
  } catch (e) {
    if (latest() && session()) Alert.alert("Can't open this chat", (e as Error).message);
  }
}

export function openRow(row: Row) {
  if (row.kind === "group") return openThread(row.thread.id);
  if (row.pending) return openThread(row.pending.id);
  void openDirect(row.bot.id);
}
