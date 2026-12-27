import { uuid } from "expo";
import { File } from "expo-file-system";
import { type Href, router, useFocusEffect } from "expo-router";
import { useCallback } from "react";
import { Alert, AppState } from "react-native";
import { create } from "zustand";
import type { AnswerInput } from "../../shared/questions";
import { pendingHandOver } from "../../shared/screens";
import type { blankBot } from "../../shared/templates";
import type { Bot, Message, ScreenSurface, ServerEvent, Thread } from "../../shared/types";
import { api, ApiError } from "./api";
import { currentPairing, currentSession, newestOnly, onForget, onServerEvent } from "./connection";
import { clearFiles, deleteCopy } from "./files";
import { showChat, useHome } from "./home";
import { EMPTY_WINDOW, mergeNewest, mergeOlder, PAGE_SIZE, removeMessage, upsertLive, type Window } from "./messages";
import { isDirectWith, type Row } from "./rows";
import { apply, useStore, wasDeleted } from "./store";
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
  answers: Record<string, Card[]>;
  notices: Record<string, string | null>;
  newFrom: Record<string, string | undefined>;
}

const INITIAL: Chat = { windows: {}, older: {}, loadFailed: {}, drafts: {}, outbox: {}, answers: {}, notices: {}, newFrom: {} };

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
let focusedAtHome = false;
const shown = new Set<string>();
let wasAway = false;

const active = () => AppState.currentState === "active";
const botOf = (botId: string) => useStore.getState().bots.find((b) => b.id === botId);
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
export const takenOf = (s: Chat, threadId: string) => [...outboxOf(s, threadId).flatMap((o) => (o.card && !o.problem ? [o.card] : [])), ...(s.answers[threadId] ?? [])];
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

const setAnswers = (threadId: string, update: (list: Card[]) => Card[]) => set({ answers: { ...get().answers, [threadId]: update(get().answers[threadId] ?? []) } });

export const notice = (threadId: string, text: string | null) => set({ notices: { ...get().notices, [threadId]: text } });

export const ALREADY_ANSWERED = "This question was already answered.";
export const ANSWERED_ELSEWHERE = "Already answered on another device.";
const QUESTION_CLOSED = "This question was already answered. Try again sends it as a message.";
const CATCHING_UP = "This chat is still catching up.";
const STILL_LOADING = "Not sent: this chat is still loading. Your message is kept here.";
const PHOTO_GONE = "A photo or file is no longer on this iPhone. Delete this message and add it again.";
const NOT_AN_ANSWER = "With a photo or file, this goes as a message and not as the answer to the question.";
const DROPPED = "The connection to your PC dropped. Try again.";
const GONE = "It was deleted on your PC.";
const CHAT_GONE = "The chat was deleted on your PC. Try again.";

function outOfSight() {
  const { threadId, listOpen, dragging } = useHome.getState();
  return focusedAtHome && (listOpen || dragging || threadId !== focused);
}

const setNewFrom = (threadId: string, id?: string) => set({ newFrom: { ...get().newFrom, [threadId]: id } });

function firstMissed(threadId: string) {
  const first = threadOf(threadId)?.firstUnreadId;
  if (!first || !shown.has(first)) return first;
  const { messages } = windowOf(get(), threadId);
  const after = messages.find((m) => m.id === first)?.seq ?? Infinity;
  return messages.find((m) => m.seq > after && m.author !== "user" && m.status !== "streaming" && !shown.has(m.id))?.id;
}

function showNew(threadId: string, first = threadOf(threadId)?.firstUnreadId) {
  if (first && !shown.has(first)) setNewFrom(threadId, first);
}

function startVisit(threadId: string) {
  setNewFrom(threadId);
  showNew(threadId);
}

const inSight = (threadId: string) => focused === threadId && !outOfSight() && active();

function markRead(threadId: string) {
  if (!inSight(threadId) || !ready(threadId) || !threadOf(threadId)?.unread) return;
  for (const m of windowOf(get(), threadId).messages) if (m.status !== "streaming") shown.add(m.id);
  void api(`/api/threads/${threadId}/read`, { method: "POST" }).catch(() => null);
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
    if (threadId === focused) showNew(threadId, firstMissed(threadId));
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
      if (inSight(e.message.threadId) && e.message.status !== "streaming") shown.add(e.message.id);
      else shown.delete(e.message.id);
      return arrived(e.message.threadId, [e.message]);
    }
    case "message.deleted":
      deleted.add(e.messageId);
      return setWindow(e.threadId, (w) => removeMessage(w, e.messageId));
    case "thread":
      if (e.thread.id === focused) showNew(focused);
      return markRead(e.thread.id);
    case "thread.deleted":
      deletedThreads.add(e.threadId);
      return dropDeleted();
    case "hello": {
      const open = focused ? get().windows[focused] : undefined;
      set({ windows: focused && open ? { [focused]: { ...open, stale: true } } : {}, older: {} });
      dropDeleted();
      if (!focused) return;
      showNew(focused);
      return void loadNewest(focused);
    }
  }
}

onServerEvent(applyChat);

AppState.addEventListener("change", (state) => {
  if (state === "background") wasAway = true;
  if (state !== "active") return;
  if (focused && wasAway) startVisit(focused);
  if (focused) markRead(focused);
  wasAway = false;
});

const copiesIn = (s: Chat) => new Set([...Object.values(s.drafts), ...Object.values(s.outbox).flat()].flatMap((d) => d.photos.map((p) => p.uri)));

useChat.subscribe((now, before) => {
  if (now.drafts === before.drafts && now.outbox === before.outbox) return;
  const kept = copiesIn(now);
  for (const uri of copiesIn(before)) if (!kept.has(uri)) deleteCopy(uri);
});

useHome.subscribe((home, before) => {
  if (home.listOpen === before.listOpen && home.dragging === before.dragging) return;
  nextOpen();
  if (focused) markRead(focused);
});

onForget(() => {
  nextOpen();
  focused = null;
  deleted.clear();
  deletedThreads.clear();
  shown.clear();
  set(INITIAL);
  clearFiles();
});

clearFiles();

export function useOpenChat(threadId: string, atHome: boolean) {
  useFocusEffect(
    useCallback(() => {
      focused = threadId;
      focusedAtHome = atHome;
      startVisit(threadId);
      markRead(threadId);
      void loadNewest(threadId);
      return () => {
        nextOpen();
        if (focused === threadId) focused = null;
      };
    }, [threadId, atHome]),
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

export function addPhotos(threadId: string, photos: Photo[], leftOut = "") {
  const answering = draftCard(windowOf(get(), threadId).messages, draftOf(get(), threadId), takenOf(get(), threadId));
  updateDraft(threadId, (d) => ({ ...d, photos: [...d.photos, ...photos] }));
  const attached = draftOf(get(), threadId).photos.length > 0;
  notice(threadId, [leftOut, answering && attached && NOT_AN_ANSWER].filter(Boolean).join(" ") || null);
}

export function removePhoto(threadId: string, key: string) {
  updateDraft(threadId, (d) => ({ ...d, photos: d.photos.filter((p) => p.key !== key) }));
}

function uploadName(name: string) {
  const extension = /\.[a-z0-9]+$/i.exec(name)?.[0] ?? "";
  const plain = name.slice(0, name.length - extension.length).replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "");
  const short = plain.length > 40 ? `${plain.slice(0, 24)}-${plain.slice(-15)}` : plain;
  return `${short || "file"}${extension}`;
}

export async function uploadPhoto(photo: Photo, wanted: () => boolean, gone: string) {
  const bytes = await new File(photo.uri).bytes().catch(() => null);
  if (!wanted()) return null;
  if (!bytes) throw new ApiError(0, gone);
  const form = new FormData();
  form.append("file", { name: uploadName(photo.name), type: photo.type, bytes: () => bytes });
  const [file] = await api<{ fileId: string }[]>("/api/upload", { method: "POST", form, timeoutMs: UPLOAD_TIMEOUT_MS });
  if (!file) throw new ApiError(0, "The upload didn't finish.");
  return file.fileId;
}

async function upload(threadId: string, id: string) {
  for (const photo of outgoing(threadId, id)?.photos.filter((p) => !p.fileId) ?? []) {
    const fileId = await uploadPhoto(photo, () => !!outgoing(threadId, id), PHOTO_GONE);
    if (!fileId) return;
    updateOutgoing(threadId, id, (o) => ({ ...o, photos: o.photos.map((p) => (p.key === photo.key ? { ...p, fileId } : p)) }));
  }
}

function notReady(threadId: string) {
  const connection = useStore.getState().connection;
  if (connection === "offline") return "Not sent: this iPhone is offline. Your message is kept here.";
  if (connection !== "connected") return "Not sent: still reconnecting to your PC. Your message is kept here.";
  if (!ready(threadId)) return STILL_LOADING;
  return null;
}

async function postAnswer(threadId: string, card: Card, input: AnswerInput) {
  const same = currentPairing();
  setAnswers(threadId, (list) => [...list, card]);
  await post(threadId, `/api/messages/${card.messageId}/answer`, { partIndex: card.partIndex, ...input }).catch((e: unknown) => {
    if (same()) setAnswers(threadId, (list) => list.filter((c) => c !== card));
    throw e;
  });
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
  const out = { id, text, photos: draft.photos, card, problem: null };
  set({
    drafts: { ...get().drafts, [threadId]: EMPTY_DRAFT },
    notices: { ...get().notices, [threadId]: null },
    outbox: { ...get().outbox, [threadId]: [...outboxOf(get(), threadId), out] },
  });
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
  const { text, card } = draftOf(get(), message.threadId);
  if (!text && card?.messageId === message.id && card.partIndex === partIndex) updateDraft(message.threadId, (d) => ({ ...d, card: undefined }));
  try {
    await postAnswer(message.threadId, { messageId: message.id, partIndex }, input);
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

const isSettled = (e: unknown) => e instanceof ApiError && e.status === 409;

export async function skipHandOver(threadId: string, card: Card) {
  try {
    await post(threadId, `/api/messages/${card.messageId}/screen`, { partIndex: card.partIndex, outcome: "skipped" });
    return null;
  } catch (e) {
    return isSettled(e) ? ANSWERED_ELSEWHERE : (e as Error).message;
  }
}

async function pendingCard(threadId: string, botId: string, surface: ScreenSurface): Promise<Card | null> {
  if (threadOf(threadId)?.needsYou === false) return null;
  const pending = pendingHandOver(await api<Message[]>(`/api/threads/${threadId}/messages`), botId, surface);
  return pending && { messageId: pending.messageId, partIndex: pending.index };
}

export async function finishHandOver(threadId: string, botId: string, surface: ScreenSurface, release: (after?: Promise<unknown>) => Promise<boolean>, opened?: Card) {
  const same = currentPairing();
  const waiting = opened ? undefined : pendingCard(threadId, botId, surface);
  const confirmed = await release(waiting);
  try {
    const card = opened ?? (await waiting);
    if (!card || !same()) return;
    if (!confirmed) throw new Error("Your PC didn't confirm that it has the screen back.");
    await api(`/api/messages/${card.messageId}/screen`, { method: "POST", body: { partIndex: card.partIndex, outcome: "done", released: true } });
  } catch (e) {
    if (same() && !isSettled(e)) Alert.alert(`Couldn't tell ${botOf(botId)?.name ?? "the bot"} you're done`, `${(e as Error).message} If the chat still says "Needs you", open the screen from there and hand it back again.`);
  }
}

export function openScreen(href: Href) {
  nextOpen();
  router.navigate(href);
}

export const openThread = (threadId: string) => openScreen({ pathname: "/chat/[id]", params: { id: threadId } });

async function directWith(botId: string, latest: () => boolean, session: () => boolean) {
  const thread = await api<Thread>(`/api/bots/${botId}/direct`, { method: "POST" });
  if (!latest()) return null;
  if (!session()) throw new ApiError(0, DROPPED);
  if (!botOf(botId)) throw new ApiError(410, GONE);
  if (deletedThreads.has(thread.id)) throw new ApiError(0, CHAT_GONE);
  const others = useStore.getState().threads.filter((t) => t.id !== thread.id && !isDirectWith(t, botId));
  useStore.setState({ threads: [threadOf(thread.id) ?? thread, ...others].sort((a, b) => b.updatedAt - a.updatedAt) });
  return thread.id;
}

function reasonFor(e: Error, botId: string, session: () => boolean) {
  if (!session()) return new ApiError(0, DROPPED);
  if (e instanceof ApiError && e.status === 410) apply({ type: "bot.deleted", botId });
  return e;
}

export async function openDirect(botId: string, open = openThread) {
  const latest = nextOpen();
  const session = currentSession();
  const known = useStore.getState().threads.find((t) => isDirectWith(t, botId));
  try {
    const threadId = await (known?.id ?? directWith(botId, latest, session));
    if (threadId && latest()) open(threadId);
  } catch (e) {
    if (latest()) Alert.alert("Can't open this chat", reasonFor(e as Error, botId, session).message);
  }
}

export async function startBot(draft: typeof blankBot & { id: string }) {
  const latest = nextOpen();
  const session = currentSession();
  try {
    if (useStore.getState().connection !== "connected") throw new ApiError(0, DROPPED);
    if (wasDeleted(draft.id)) throw new ApiError(410, GONE);
    const bot = await api<Bot>("/api/bots", { method: "POST", body: draft });
    if (!latest()) return null;
    if (!session()) throw new ApiError(0, DROPPED);
    if (wasDeleted(bot.id)) throw new ApiError(410, GONE);
    if (!botOf(bot.id)) apply({ type: "bot", bot });
    return await directWith(bot.id, latest, session);
  } catch (e) {
    if (latest()) throw reasonFor(e as Error, draft.id, session);
    return null;
  }
}

function openAtHome(threadId: string) {
  nextOpen();
  showChat(threadId);
}

export function openRow(row: Row) {
  if (row.kind === "group") return openAtHome(row.thread.id);
  if (row.pending) return openAtHome(row.pending.id);
  void openDirect(row.bot.id, openAtHome);
}
