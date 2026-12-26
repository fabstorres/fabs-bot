import { uuid } from "expo";
import { File } from "expo-file-system";
import { router, useFocusEffect } from "expo-router";
import { useCallback } from "react";
import { Alert, AppState } from "react-native";
import { create } from "zustand";
import type { Bot, Message, ServerEvent, Thread } from "../../shared/types";
import { api, ApiError } from "./api";
import { currentPairing, currentSession, newestOnly, onForget, onServerEvent } from "./connection";
import { clearFiles } from "./files";
import { EMPTY_WINDOW, mergeNewest, mergeOlder, PAGE_SIZE, removeMessage, upsertLive, type Window } from "./messages";
import { madeSince, type BotDraft } from "./new-bot";
import type { Row } from "./rows";
import { apply, useStore } from "./store";
import { draftCard } from "./thread";

export type Photo = { key: string; uri: string; name: string; type: string; width: number; height: number; fileId?: string };
export type Card = { messageId: string; partIndex: number };
export type Draft = { id: string; text: string; photos: Photo[]; card?: Card | null };

interface Chat {
  windows: Record<string, Window>;
  older: Record<string, "loading" | "failed" | null>;
  loadFailed: Record<string, boolean>;
  drafts: Record<string, Draft>;
  sending: Record<string, string | undefined>;
  notices: Record<string, string | null>;
}

const INITIAL: Chat = { windows: {}, older: {}, loadFailed: {}, drafts: {}, sending: {}, notices: {} };

export const useChat = create<Chat>(() => INITIAL);

const set = useChat.setState;
const get = useChat.getState;

const EMPTY_DRAFT: Draft = { id: "", text: "", photos: [] };
const UPLOAD_TIMEOUT_MS = 120_000;
const LIMIT_CHECK_TIMEOUT_MS = 30_000;
const deleted = new Set<string>();
const deletedThreads = new Set<string>();
const deletedBots = new Set<string>();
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
const CATCHING_UP = "This chat is still catching up.";
const STILL_LOADING = "Not sent: this chat is still loading. Your message is kept here.";
const DROPPED = "The connection to your PC dropped. Try again.";

function markRead(threadId: string) {
  if (focused === threadId && active() && ready(threadId) && threadOf(threadId)?.unread) void api(`/api/threads/${threadId}/read`, { method: "POST" }).catch(() => null);
}

function post<T>(threadId: string, path: string, body?: unknown, timeoutMs?: number) {
  return ready(threadId) ? api<T>(path, { method: "POST", body, timeoutMs }) : Promise.reject(new ApiError(0, CATCHING_UP));
}

function settle(threadId: string, id: string, fileIds: string[]) {
  const d = draftOf(get(), threadId);
  const inFlight = get().sending[threadId] === id;
  if (!inFlight && d.id !== id) return;
  if (inFlight) set({ sending: { ...get().sending, [threadId]: undefined } });
  updateDraft(threadId, () => (d.id === id ? EMPTY_DRAFT : { ...d, card: undefined, photos: d.photos.filter((p) => !p.fileId || !fileIds.includes(p.fileId)) }));
  notice(threadId, null);
}

function arrived(threadId: string, messages: Message[]) {
  const { sending, drafts } = get();
  const sent = messages.find((m) => m.id === sending[threadId] || m.id === drafts[threadId]?.id);
  if (sent) settle(threadId, sent.id, sent.parts.flatMap((p) => (p.type === "file" ? [p.fileId] : [])));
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
      return void deletedThreads.add(e.threadId);
    case "bot.deleted":
      return void deletedBots.add(e.botId);
    case "hello": {
      const open = focused ? get().windows[focused] : undefined;
      set({ windows: focused && open ? { [focused]: { ...open, stale: true } } : {}, older: {} });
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
  deletedBots.clear();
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
  updateDraft(threadId, (d) => ({ ...d, id: uuid.v4(), text, card: text ? draftCard(windowOf(get(), threadId).messages, d) : undefined }));
  if (get().notices[threadId]) notice(threadId, null);
}

export function pickCard(threadId: string, card: Card) {
  updateDraft(threadId, (d) => ({ ...d, card }));
  notice(threadId, null);
}

export function addPhotos(threadId: string, photos: Photo[]) {
  updateDraft(threadId, (d) => ({ ...d, id: uuid.v4(), photos: [...d.photos, ...photos] }));
  notice(threadId, null);
}

export function removePhoto(threadId: string, key: string) {
  updateDraft(threadId, (d) => ({ ...d, id: uuid.v4(), photos: d.photos.filter((p) => p.key !== key) }));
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
  if (!ready(threadId)) return STILL_LOADING;
  return null;
}

function questionClosed(threadId: string) {
  updateDraft(threadId, (d) => ({ ...d, card: null }));
  notice(threadId, `Not sent. ${QUESTION_CLOSED}`);
  return false;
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
  const card = draft.photos.length ? null : draftCard(windowOf(get(), threadId).messages, draft);
  const same = currentPairing();
  const mine = () => same() && get().sending[threadId] === draft.id;
  set({ sending: { ...get().sending, [threadId]: draft.id }, notices: { ...get().notices, [threadId]: null } });
  try {
    const photos = await upload(threadId, draft.photos, mine);
    if (!photos) return false;
    const fileIds = photos.map((p) => p.fileId!);
    if (card) await post(threadId, `/api/messages/${card.messageId}/answer`, { partIndex: card.partIndex, text });
    else await post(threadId, `/api/threads/${threadId}/messages`, { id: draft.id, text, fileIds });
    if (same()) settle(threadId, draft.id, fileIds);
    return same();
  } catch (e) {
    if (!mine()) return false;
    if (e instanceof ApiError && e.status === 400 && card) return questionClosed(threadId);
    notice(threadId, `Not sent. ${(e as Error).message} Your message is kept here.`);
    return false;
  } finally {
    if (mine()) set({ sending: { ...get().sending, [threadId]: undefined } });
  }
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
  const same = currentPairing();
  const emptyBox = !draftOf(get(), message.threadId).text;
  try {
    await post(message.threadId, `/api/messages/${message.id}/answer`, { partIndex, ...input });
    const { card } = draftOf(get(), message.threadId);
    if (same() && emptyBox && card?.messageId === message.id && card.partIndex === partIndex) updateDraft(message.threadId, (d) => ({ ...d, card: undefined }));
    return null;
  } catch (e) {
    return e instanceof ApiError && e.status === 400 ? ALREADY_ANSWERED : (e as Error).message;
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

async function directWith(botId: string, current: () => boolean) {
  const known = useStore.getState().threads.find((t) => t.kind === "direct" && t.memberIds.length === 1 && t.memberIds[0] === botId);
  if (known) return known.id;
  const session = currentSession();
  const thread = await api<Thread>(`/api/bots/${botId}/direct`, { method: "POST" });
  if (!current() || deletedThreads.has(thread.id) || !(session() || threadOf(thread.id))) return null;
  if (!threadOf(thread.id)) useStore.setState({ threads: [thread, ...useStore.getState().threads].sort((a, b) => b.updatedAt - a.updatedAt) });
  return thread.id;
}

export async function openDirect(botId: string) {
  const latest = nextOpen();
  const session = currentSession();
  try {
    const threadId = await directWith(botId, latest);
    if (threadId) openThread(threadId);
  } catch (e) {
    if (latest() && session()) Alert.alert("Can't open this chat", (e as Error).message);
  }
}

async function findOrMake(draft: BotDraft, before: ReadonlySet<string>, current: () => boolean) {
  const session = currentSession();
  const bots = await api<Bot[]>("/api/bots");
  if (!current() || !session() || useStore.getState().connection !== "connected") return null;
  const bot = madeSince(before, bots, draft) ?? (await api<Bot>("/api/bots", { method: "POST", body: draft }));
  const listed = useStore.getState().bots.some((b) => b.id === bot.id);
  if (!current() || deletedBots.has(bot.id) || !(session() || listed)) return null;
  if (!listed) apply({ type: "bot", bot });
  return bot;
}

export async function startBot(draft: BotDraft, before: ReadonlySet<string>) {
  const latest = nextOpen();
  const same = currentPairing();
  const current = () => latest() && same();
  try {
    const bot = await findOrMake(draft, before, current);
    const threadId = bot && (await directWith(bot.id, current));
    if (!threadId) throw new ApiError(0, DROPPED);
    return threadId;
  } catch (e) {
    if (current()) throw e;
    return null;
  }
}

export function openRow(row: Row) {
  if (row.kind === "group") return openThread(row.thread.id);
  if (row.pending) return openThread(row.pending.id);
  void openDirect(row.bot.id);
}
