import { File } from "expo-file-system";
import { router, useFocusEffect } from "expo-router";
import { useCallback } from "react";
import { Alert, AppState } from "react-native";
import { create } from "zustand";
import type { Message, ServerEvent, Thread } from "../../shared/types";
import { api, ApiError } from "./api";
import { currentPairing, newestOnly, onForget, onServerEvent } from "./connection";
import { clearFiles } from "./files";
import { EMPTY_WINDOW, mergeNewest, mergeOlder, PAGE_SIZE, removeMessage, upsertLive, type Window } from "./messages";
import type { Row } from "./rows";
import { useStore } from "./store";
import { draftCard, isOpenCard } from "./thread";

export type Photo = { key: string; uri: string; name: string; type: string; width: number; height: number; fileId?: string };
export type Card = { messageId: string; partIndex: number };
export type Draft = { text: string; photos: Photo[]; card: Card | null };

interface Chat {
  windows: Record<string, Window>;
  older: Record<string, "loading" | "failed" | null>;
  loadFailed: Record<string, boolean>;
  drafts: Record<string, Draft>;
  sending: Record<string, boolean>;
  notices: Record<string, string | null>;
}

const INITIAL: Chat = { windows: {}, older: {}, loadFailed: {}, drafts: {}, sending: {}, notices: {} };

export const useChat = create<Chat>(() => INITIAL);

const set = useChat.setState;
const get = useChat.getState;

const EMPTY_DRAFT: Draft = { text: "", photos: [], card: null };
const UPLOAD_TIMEOUT_MS = 120_000;
const LIMIT_CHECK_TIMEOUT_MS = 30_000;
const deleted = new Set<string>();
const deletedThreads = new Set<string>();
const nextOpen = newestOnly();
let newestApplied: Record<string, number> = {};
let held: Record<string, Record<string, Message> | undefined> = {};
let unsettled: Record<string, { text: string; fileIds: string[]; card: Card | null; known: Set<string>; delivered: boolean } | undefined> = {};
let clock = 0;
let focused: string | null = null;

const active = () => AppState.currentState === "active";
const threadOf = (threadId: string) => useStore.getState().threads.find((t) => t.id === threadId);

function upToDate(threadId: string) {
  const w = get().windows[threadId];
  return useStore.getState().connection === "connected" && !!w?.loaded && !w.stale;
}

export const windowOf = (s: Chat, threadId: string) => s.windows[threadId] ?? EMPTY_WINDOW;
export const draftOf = (s: Chat, threadId: string) => s.drafts[threadId] ?? EMPTY_DRAFT;

function setWindow(threadId: string, update: (w: Window) => Window) {
  const w = get().windows[threadId];
  if (w) set({ windows: { ...get().windows, [threadId]: update(w) } });
}

function updateDraft(threadId: string, update: (d: Draft) => Draft) {
  set({ drafts: { ...get().drafts, [threadId]: update(draftOf(get(), threadId)) } });
}

export const notice = (threadId: string, text: string | null) => set({ notices: { ...get().notices, [threadId]: text } });

export const ALREADY_ANSWERED = "This question was already answered.";
export const ANSWERED_ELSEWHERE = "Already answered on another device.";
const QUESTION_CLOSED = "This question was already answered. Your text is kept: send it again as a message, or pick Something else on another question.";

function markRead(threadId: string) {
  if (focused === threadId && active() && upToDate(threadId) && threadOf(threadId)?.unread) void api(`/api/threads/${threadId}/read`, { method: "POST" }).catch(() => null);
}

export async function loadNewest(threadId: string) {
  const same = currentPairing();
  const startedAt = ++clock;
  set({ windows: { ...get().windows, [threadId]: get().windows[threadId] ?? EMPTY_WINDOW }, loadFailed: { ...get().loadFailed, [threadId]: false } });
  try {
    const page = await api<Message[]>(`/api/threads/${threadId}/messages?limit=${PAGE_SIZE}`);
    if (!same() || (newestApplied[threadId] ?? 0) > startedAt) return;
    newestApplied[threadId] = startedAt;
    setWindow(threadId, (w) => mergeNewest(w, page, startedAt, PAGE_SIZE, deleted));
    settle(threadId, page);
    markRead(threadId);
  } catch {
    if (same()) set({ loadFailed: { ...get().loadFailed, [threadId]: true } });
  }
}

export async function loadOlder(threadId: string) {
  const w = get().windows[threadId];
  const before = w?.messages[0]?.seq;
  if (!w?.loaded || w.start || w.stale || before === undefined || get().older[threadId] === "loading") return;
  const same = currentPairing();
  held[threadId] = {};
  set({ older: { ...get().older, [threadId]: "loading" } });
  try {
    const page = await api<Message[]>(`/api/threads/${threadId}/messages?limit=${PAGE_SIZE}&before=${before}`);
    if (!same()) return;
    const edits = held[threadId] ?? {};
    setWindow(threadId, (current) => (current.messages[0]?.seq === before ? mergeOlder(current, page, PAGE_SIZE, deleted, edits) : current));
    set({ older: { ...get().older, [threadId]: null } });
  } catch {
    if (same()) set({ older: { ...get().older, [threadId]: "failed" } });
  } finally {
    held[threadId] = undefined;
  }
}

function sameMessage(m: Message, sent: { text: string; fileIds: string[] }) {
  const text = m.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n");
  const fileIds = m.parts.flatMap((p) => (p.type === "file" ? [p.fileId] : []));
  return m.author === "user" && text === sent.text && fileIds.join() === sent.fileIds.join();
}

function sameAnswer(m: Message, card: Card, text: string) {
  const part = m.parts[card.partIndex];
  return m.id === card.messageId && part?.type === "question" && part.customAnswer === text;
}

function settle(threadId: string, messages: Message[]) {
  const sent = unsettled[threadId];
  if (!sent) return;
  const arrived = (m: Message) => (sent.card ? sameAnswer(m, sent.card, sent.text) : !sent.known.has(m.id) && sameMessage(m, sent));
  if (!messages.some(arrived)) return;
  sent.delivered = true;
  if (get().sending[threadId]) return;
  unsettled[threadId] = undefined;
  updateDraft(threadId, () => EMPTY_DRAFT);
  notice(threadId, null);
}

function applyChat(e: ServerEvent) {
  switch (e.type) {
    case "message": {
      const at = ++clock;
      const edits = held[e.message.threadId];
      if (edits) edits[e.message.id] = e.message;
      setWindow(e.message.threadId, (w) => upsertLive(w, e.message, at));
      return settle(e.message.threadId, [e.message]);
    }
    case "message.deleted":
      deleted.add(e.messageId);
      return setWindow(e.threadId, (w) => removeMessage(w, e.messageId));
    case "thread":
      return markRead(e.thread.id);
    case "thread.deleted":
      return void deletedThreads.add(e.threadId);
    case "hello": {
      const open = focused ? get().windows[focused] : undefined;
      set({ windows: focused && open ? { [focused]: { ...open, stale: true } } : {} });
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
  focused = null;
  deleted.clear();
  deletedThreads.clear();
  newestApplied = {};
  held = {};
  unsettled = {};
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
  unsettled[threadId] = undefined;
  updateDraft(threadId, (d) => ({ ...d, text, card: draftCard(windowOf(get(), threadId).messages, d) }));
  if (get().notices[threadId]) notice(threadId, null);
}

export function pickCard(threadId: string, card: Card) {
  unsettled[threadId] = undefined;
  updateDraft(threadId, (d) => ({ ...d, card }));
  notice(threadId, null);
}

export function addPhotos(threadId: string, photos: Photo[]) {
  unsettled[threadId] = undefined;
  updateDraft(threadId, (d) => ({ ...d, photos: [...d.photos, ...photos] }));
  notice(threadId, null);
}

export function removePhoto(threadId: string, key: string) {
  unsettled[threadId] = undefined;
  updateDraft(threadId, (d) => ({ ...d, photos: d.photos.filter((p) => p.key !== key) }));
}

function uploadName(name: string) {
  const extension = /\.[a-z]+$/i.exec(name)?.[0] ?? "";
  const plain = name.slice(0, name.length - extension.length).replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return `${plain || "photo"}${extension}`;
}

async function upload(threadId: string, photos: Photo[], same: () => boolean) {
  const done: Photo[] = [];
  for (const photo of photos) {
    if (photo.fileId) {
      done.push(photo);
      continue;
    }
    const form = new FormData();
    form.append("file", { name: uploadName(photo.name), type: photo.type, bytes: () => new File(photo.uri).bytes() });
    const [file] = await api<{ fileId: string }[]>("/api/upload", { method: "POST", form, timeoutMs: UPLOAD_TIMEOUT_MS });
    if (!same()) return null;
    if (!file) throw new ApiError(0, "The photo didn't upload.");
    const uploaded = { ...photo, fileId: file.fileId };
    done.push(uploaded);
    updateDraft(threadId, (d) => ({ ...d, photos: d.photos.map((p) => (p.key === photo.key ? uploaded : p)) }));
  }
  return done;
}

function notReady(threadId: string) {
  const connection = useStore.getState().connection;
  if (connection === "offline") return "Not sent: this iPhone is offline. Your message is kept here.";
  if (connection !== "connected") return "Not sent: still reconnecting to your PC. Your message is kept here.";
  if (!upToDate(threadId)) return "Not sent: this chat is still loading. Your message is kept here.";
  return null;
}

function questionClosed(threadId: string) {
  updateDraft(threadId, (d) => ({ ...d, card: null }));
  notice(threadId, `Not sent. ${QUESTION_CLOSED}`);
  return false;
}

function delivered(threadId: string) {
  unsettled[threadId] = undefined;
  updateDraft(threadId, () => EMPTY_DRAFT);
  return true;
}

export async function send(threadId: string) {
  const draft = draftOf(get(), threadId);
  const text = draft.text.trim();
  if ((!text && !draft.photos.length) || get().sending[threadId]) return false;
  const problem = notReady(threadId);
  if (problem) {
    notice(threadId, problem);
    return false;
  }
  const messages = windowOf(get(), threadId).messages;
  const card = draft.photos.length ? null : draftCard(messages, draft);
  if (card && !isOpenCard(messages, card)) return questionClosed(threadId);
  const same = currentPairing();
  set({ sending: { ...get().sending, [threadId]: true }, notices: { ...get().notices, [threadId]: null } });
  try {
    const photos = await upload(threadId, draft.photos, same);
    if (!photos) return false;
    const fileIds = photos.map((p) => p.fileId!);
    unsettled[threadId] = { text, fileIds, card, known: new Set(windowOf(get(), threadId).messages.map((m) => m.id)), delivered: false };
    if (card) await api(`/api/messages/${card.messageId}/answer`, { method: "POST", body: { partIndex: card.partIndex, text } });
    else await api(`/api/threads/${threadId}/messages`, { method: "POST", body: { text, fileIds } });
    return same() && delivered(threadId);
  } catch (e) {
    if (!same()) return false;
    if (unsettled[threadId]?.delivered) return delivered(threadId);
    if (e instanceof ApiError && e.status === 400 && card) return questionClosed(threadId);
    notice(threadId, `Not sent. ${(e as Error).message} Your message is kept here.`);
    return false;
  } finally {
    if (same()) set({ sending: { ...get().sending, [threadId]: false } });
  }
}

export async function stop(threadId: string) {
  notice(threadId, null);
  await api(`/api/threads/${threadId}/stop`, { method: "POST" }).catch((e: Error) => notice(threadId, `Couldn't stop. ${e.message}`));
}

export async function settleLimit(message: Message, action: "continue" | "cancel") {
  notice(message.threadId, null);
  await api(`/api/messages/${message.id}/limit`, { method: "POST", body: { action }, timeoutMs: LIMIT_CHECK_TIMEOUT_MS }).catch((e: Error) => notice(message.threadId, `Couldn't ${action}. ${e.message}`));
}

export async function answer(messageId: string, partIndex: number, input: { option?: number; options?: number[] }) {
  try {
    await api(`/api/messages/${messageId}/answer`, { method: "POST", body: { partIndex, ...input } });
    return null;
  } catch (e) {
    return e instanceof ApiError && e.status === 400 ? ALREADY_ANSWERED : (e as Error).message;
  }
}

export async function decide(requestId: string, decision: "allow" | "deny") {
  try {
    await api(`/api/approvals/${requestId}`, { method: "POST", body: { decision } });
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
  const same = currentPairing();
  try {
    const thread = await api<Thread>(`/api/bots/${botId}/direct`, { method: "POST" });
    if (!latest() || !same() || deletedThreads.has(thread.id)) return;
    if (!threadOf(thread.id)) useStore.setState({ threads: [thread, ...useStore.getState().threads].sort((a, b) => b.updatedAt - a.updatedAt) });
    openThread(thread.id);
  } catch (e) {
    if (latest() && same()) Alert.alert("Can't open this chat", (e as Error).message);
  }
}

export function openRow(row: Row) {
  if (row.kind === "group") return openThread(row.thread.id);
  if (row.pending) return openThread(row.pending.id);
  void openDirect(row.bot.id);
}
