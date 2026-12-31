import { flushSync } from "react-dom";
import { toast } from "sonner";
import { create } from "zustand";
import type { Bot, BotStatus, HostInfo, Link, Message, ScreenState, ScreenSurface, ServerEvent, Thread } from "../../shared/types";
import { api, Unpaired } from "./api";
import type { Target } from "./draft";

export type Modal = { kind: "bot"; botId: string } | { kind: "file"; url: string; name: string } | { kind: "delete"; id: string; name: string } | { kind: "palette" } | { kind: "shortcuts" } | null;

export type SettingsSection = "providers" | "plugins" | "pc" | "appearance";

type SettingsView = { section?: SettingsSection; app?: string };

export type Page = { fileId: string; title: string };

type View = { thread?: string; creating?: boolean; page?: Page };

export type Attachment = { fileId: string; name: string; size: number };

export type Connection = "connecting" | "connected" | "reconnecting" | "offline";
export type Failure = "offline" | "no-answer" | "timeout";

interface State {
  connection: Connection;
  failure: Failure | null;
  graceElapsed: boolean;
  hostname: string | null;
  unpaired: boolean;
  loaded: boolean;
  bots: Bot[];
  statuses: Record<string, BotStatus>;
  threads: Thread[];
  links: Link[];
  screens: Record<string, ScreenState>;
  chromium: boolean;
  computers: Record<string, ScreenState>;
  linkPreviews: boolean;
  screen: { botId: string; take: boolean; openedAt: number; surface?: ScreenSurface } | null;
  messages: Record<string, Message[]>;
  openThreadId: string | null;
  selectedCard: Target;
  unreadFrom?: string;
  creating: boolean;
  page: Page | null;
  pageOpener: HTMLElement | null;
  settings: SettingsView | null;
  limitsOpen: boolean;
  panelOpen: boolean;
  sidebarCollapsed: boolean;
  modal: Modal;
  /** The control focus returns to once the modal closes. */
  modalOpener: HTMLElement | null;
  pins: string[];
  devicesVersion: number;
  connectorsVersion: number;
  providersVersion: number;
  attachments: Record<string, Attachment[]>;
  uploads: Record<string, number>;
}

export const useStore = create<State>(() => ({
  connection: "connecting",
  failure: null,
  graceElapsed: false,
  hostname: null,
  unpaired: false,
  loaded: false,
  bots: [],
  statuses: {},
  threads: [],
  links: [],
  screens: {},
  chromium: true,
  computers: {},
  linkPreviews: false,
  screen: null,
  messages: {},
  openThreadId: null,
  selectedCard: null,
  creating: false,
  page: null,
  pageOpener: null,
  settings: null,
  limitsOpen: false,
  panelOpen: false,
  sidebarCollapsed: savedSidebarCollapsed(),
  modal: null,
  modalOpener: null,
  pins: [],
  devicesVersion: 0,
  connectorsVersion: 0,
  providersVersion: 0,
  attachments: savedAttachments(),
  uploads: {},
}));

const set = useStore.setState;
const get = useStore.getState;

function upsert<T extends { id: string }>(list: T[], item: T): T[] {
  const i = list.findIndex((x) => x.id === item.id);
  if (i < 0) return [...list, item];
  const next = list.slice();
  next[i] = item;
  return next;
}

const undropped = new Set<string>();

export function dropDraft(id: string) {
  undropped.add(id);
  api.del(`/api/connectors/${id}/draft`).then(
    () => undropped.delete(id),
    () => {},
  );
}

export function apply(e: ServerEvent) {
  switch (e.type) {
    case "hello": {
      const { loaded, openThreadId, modal, messages, threads: before } = get();
      const threads = e.threads.filter((t) => t.kind !== "direct" || t.memberIds.length > 0);
      set({
        bots: e.bots,
        statuses: Object.fromEntries(e.statuses.map((s) => [s.botId, s])),
        threads,
        messages: Object.fromEntries(Object.entries(messages).filter(([id]) => id === openThreadId)),
        openThreadId: threads.some((t) => t.id === openThreadId) ? openThreadId : null,
        links: e.links,
        screens: Object.fromEntries(e.screens.map((s) => [s.botId, s])),
        chromium: e.chromium,
        computers: Object.fromEntries(e.computers.map((s) => [s.botId, s])),
        pins: e.pins ?? [],
        loaded: true,
        devicesVersion: get().devicesVersion + 1,
        connectorsVersion: get().connectorsVersion + 1,
        providersVersion: get().providersVersion + 1,
      });
      undropped.forEach(dropDraft);
      if (modal?.kind === "delete" && ![...e.bots, ...threads].some((chat) => chat.id === modal.id)) chatDeleted(modal.id);
      const open = threads.find((t) => t.id === openThreadId);
      if (open) void reload(open);
      else if (loaded) leaveDeleted(before.find((t) => t.id === openThreadId));
      else land(threads);
      break;
    }
    case "bot":
      set({ bots: upsert(get().bots, e.bot) });
      break;
    case "bot.deleted": {
      const open = get().threads.find((t) => t.id === get().openThreadId);
      set({
        bots: get().bots.filter((b) => b.id !== e.botId),
        openThreadId: open && isDirectWith(open, e.botId) ? null : get().openThreadId,
      });
      chatDeleted(e.botId);
      break;
    }
    case "status":
      set({ statuses: { ...get().statuses, [e.status.botId]: e.status } });
      break;
    case "thread":
      set({ threads: upsert(get().threads, e.thread).sort((a, b) => b.updatedAt - a.updatedAt) });
      readWatched();
      if (e.thread.id === get().openThreadId && !e.thread.memberIds.includes(get().screen?.botId ?? "")) closeScreen();
      break;
    case "thread.deleted": {
      const open = get().threads.find((t) => t.id === get().openThreadId);
      set({
        threads: get().threads.filter((t) => t.id !== e.threadId),
        openThreadId: get().openThreadId === e.threadId ? null : get().openThreadId,
      });
      chatDeleted(e.threadId);
      if (open?.id === e.threadId) leaveDeleted(open);
      break;
    }
    case "thread.open":
      if (get().openThreadId === e.fromThreadId) openNestedThread(e.threadId);
      break;
    case "message": {
      const list = get().messages[e.message.threadId];
      if (!list) break;
      set({
        messages: {
          ...get().messages,
          [e.message.threadId]: upsert(list, e.message).sort((a, b) => a.seq - b.seq),
        },
      });
      break;
    }
    case "message.deleted": {
      deletedIds.add(e.messageId);
      const list = get().messages[e.threadId];
      if (list) set({ messages: { ...get().messages, [e.threadId]: list.filter((m) => m.id !== e.messageId) } });
      break;
    }
    case "link.start":
      set({ links: [...get().links, e.link] });
      break;
    case "link.end":
      set({ links: get().links.filter((l) => l.id !== e.linkId) });
      break;
    case "pins": {
      const focused = chatOf(document.activeElement);
      flushSync(() => set({ pins: e.ids }));
      if (focused) focusChat(focused);
      break;
    }
    case "devices":
      set({ devicesVersion: get().devicesVersion + 1 });
      break;
    case "connectors":
      set({ connectorsVersion: get().connectorsVersion + 1 });
      break;
    case "providers":
      set({ providersVersion: get().providersVersion + 1 });
      break;
    case "link-previews":
      set({ linkPreviews: e.enabled });
      break;
    case "screen":
      set({ screens: { ...get().screens, [e.screen.botId]: e.screen } });
      break;
    case "computer":
      set({ computers: { ...get().computers, [e.computer.botId]: e.computer } });
      break;
  }
}

const GRACE_MS = 2_000;
const STABLE_MS = 30_000;
const PROBE_TIMEOUT_MS = 15_000;
const RETRY_BASE_MS = 1_000;
const RETRY_MAX_MS = 300_000;
const HEARTBEAT_SLACK_MS = 5_000;

let socket: WebSocket | null = null;
const deletedIds = new Set<string>();
const marking = new Map<string, Promise<unknown>>();
let latest = 0;
let failures = 0;
let openedAt = 0;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let graceTimer: ReturnType<typeof setTimeout> | undefined;
let heartbeatTimer: ReturnType<typeof setTimeout> | undefined;

export function retryDelay(previousFailures: number, random: number) {
  const ceiling = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** (previousFailures + 1));
  return Math.round(ceiling / 2 + (ceiling / 2) * random);
}

function setConnection(connection: Connection, failure: Failure | null) {
  if (connection !== get().connection) {
    clearTimeout(graceTimer);
    if (connection === "reconnecting") graceTimer = setTimeout(() => set({ graceElapsed: true }), GRACE_MS);
    set({ graceElapsed: false });
  }
  set({ connection, failure });
}

const probe = () => api.get<HostInfo>("/api/host", AbortSignal.timeout(PROBE_TIMEOUT_MS));

function lose(failure: Failure | null) {
  if (!navigator.onLine) return setConnection("offline", "offline");
  setConnection("reconnecting", failure);
  retryTimer = setTimeout(open, retryDelay(failures++, Math.random()));
}

function dropped() {
  clearTimeout(heartbeatTimer);
  const wasOpen = openedAt > 0;
  if (wasOpen && Date.now() - openedAt >= STABLE_MS) failures = 0;
  socket = null;
  openedAt = 0;
  lose(wasOpen ? null : "no-answer");
}

async function open() {
  const id = ++latest;
  clearTimeout(retryTimer);
  if (socket) {
    socket.onclose = null;
    socket.close();
    socket = null;
  }
  const host = await probe().catch((e: Error) => e);
  if (id !== latest) return;
  if (host instanceof Unpaired) return set({ unpaired: true });
  if (host instanceof Error) return lose(host.name === "TimeoutError" ? "timeout" : "no-answer");
  set({ hostname: host.hostname });
  const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
  socket = ws;
  ws.onopen = () => {
    openedAt = Date.now();
    set({ unpaired: false });
    setConnection("connected", null);
  };
  ws.onmessage = (m) => {
    const e: ServerEvent = JSON.parse(m.data);
    if (e.type === "heartbeat") expectHeartbeat(ws, e.everyMs);
    else apply(e);
  };
  ws.onclose = () => socket === ws && dropped();
}

function check(ws: WebSocket) {
  const id = ++latest;
  probe().catch(() => {
    if (id !== latest || socket !== ws) return;
    ws.close();
    dropped();
  });
}

function expectHeartbeat(ws: WebSocket, everyMs: number) {
  clearTimeout(heartbeatTimer);
  heartbeatTimer = setTimeout(() => {
    if (socket !== ws) return;
    ws.close();
    dropped();
  }, 2 * everyMs + HEARTBEAT_SLACK_MS);
}

export function reconnect() {
  if (socket && get().connection === "connected") return check(socket);
  failures = 0;
  void open();
}

export function connect() {
  window.addEventListener("online", reconnect);
  window.addEventListener("offline", reconnect);
  window.addEventListener("focus", catchUp);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && reconnect());
  void open();
}

export const isConnected = (s: State) => s.connection === "connected";
export const showOffline = (s: State) => s.connection === "offline" || (s.connection === "reconnecting" && s.graceElapsed);
export const hasChats = (s: State) => s.bots.length > 0 || s.threads.some((t) => t.kind === "group");
export const offlineTitle = (s: State) => `${s.hostname ?? "Fabs Bot"} is ${s.connection === "offline" ? "offline" : "reconnecting"}`;

export function offlineReason(s: State) {
  if (s.failure === "offline") return "This device is offline";
  if (s.failure === "timeout") return `${s.hostname ?? "Fabs Bot"} did not answer in time`;
  if (s.failure === "no-answer") return s.hostname ? `Fabs Bot on ${s.hostname} did not answer` : "Fabs Bot did not answer";
  return null;
}

export async function loadMessages(threadId: string) {
  const msgs = await api.get<Message[]>(`/api/threads/${threadId}/messages`);
  set({ messages: { ...get().messages, [threadId]: msgs.filter((m) => !deletedIds.has(m.id)) } });
}

async function reload({ id, firstUnreadId }: Thread) {
  if (firstUnreadId) set({ unreadFrom: undefined });
  await loadMessages(id);
  if (firstUnreadId && get().openThreadId === id) set({ unreadFrom: firstUnreadId });
  readWatched();
}

const here = (): { view?: View; depth: number } => ({ depth: 0, ...(globalThis.history?.state as object | null) });

let moves = 0;
let depth = here().depth;
let closing = false;
let lastPageOpener: HTMLElement | null = null;

function write(view?: View, onTop = false) {
  if (onTop) history.pushState({ view, depth: ++depth }, "");
  else history.replaceState({ view, depth }, "");
}

function show(view: View) {
  moves++;
  if (view.thread !== get().openThreadId) {
    set({ selectedCard: null });
    lastPageOpener = null;
    if (get().panelOpen && panelFloats()) closePanel();
  }
  set({
    unreadFrom: lineIn(view.thread),
    openThreadId: view.thread ?? null,
    creating: !!view.creating,
    page: view.page ?? null,
    pageOpener: view.page ? lastPageOpener : null,
    settings: null,
    limitsOpen: false,
    screen: null,
  });
  if (view.thread) {
    void loadMessages(view.thread);
    markRead(view.thread).catch(() => {});
  }
}

function go(view: View, stack: boolean) {
  if (view.thread && get().page && view.thread === get().openThreadId) {
    moves++;
    markRead(view.thread).catch(() => {});
    return closePage();
  }
  write(view, stack || !here().view);
  show(view);
}

export const wideQuery = () => window.matchMedia("(min-width: 768px)");
const wide = () => wideQuery().matches;

/** On desktop, start in the latest chat instead of an empty pane. */
function land(threads: Thread[]) {
  if (get().creating) return;
  if (!wide()) {
    const onTopOfChat = depth > 1 || here().view?.page;
    if (onTopOfChat) write();
    return;
  }
  const latest = threads.find((t) => t.kind !== "backchannel");
  if (!latest) return;
  write({ thread: latest.id });
  show({ thread: latest.id });
}

export const openThread = (threadId: string) => go({ thread: threadId }, false);
/** Stacks on top of the current chat, so Back returns to it. */
export const openNestedThread = (threadId: string) => go({ thread: threadId }, true);
export const startCreating = () => go({ creating: true }, false);
export const openSettings = (section?: SettingsSection) => set({ settings: { section: section ?? (wide() ? "providers" : undefined) }, modalOpener: focusedOpener() });
export const openAppAccounts = (app: string) => set({ settings: { section: "plugins", app }, modalOpener: get().settings ? get().modalOpener : focusedOpener() });
export const closeSettings = () => set({ settings: null });
export const openLimits = () => set({ limitsOpen: true, modalOpener: focusedOpener() });
export const closeLimits = () => set({ limitsOpen: false });
export function openSettingsSection(section?: SettingsSection) {
  const previous = get().settings?.section;
  flushSync(() => set({ settings: { section } }));
  if (section && wide()) return;
  const target = section ? "settings-section-title" : previous ? `settings-nav-${previous}` : "settings-title";
  if (target) document.getElementById(target)?.focus();
}

function isGone(threadId?: string) {
  const thread = get().threads.find((t) => t.id === threadId);
  return thread ? thread.kind === "direct" && !thread.memberIds.some((id) => botById(id)) : !!threadId;
}

export function restoreView() {
  if (get().modal?.kind === "delete") closeModal();
  const { page, pageOpener, openThreadId } = get();
  const from = depth;
  depth = here().depth;
  if (closing && page && openThreadId && here().view?.thread !== openThreadId) write({ thread: openThreadId }, true);
  closing = false;
  const { view = {} } = here();
  if (isGone(view.thread)) return depth > from && window.navigation?.canGoForward ? void window.navigation.forward() : goBack();
  if (!page || view.page || view.thread !== openThreadId) return show(view);
  flushSync(() => set({ page: null, settings: null, limitsOpen: false }));
  pageOpener?.focus({ preventScroll: true });
  set({ pageOpener: null });
}

export function goBack() {
  if (depth > 0 && window.navigation?.canGoBack !== false) return void (window.navigation ?? history).back();
  write();
  show({});
}

function leaveDeleted(chat?: Thread) {
  if (chat && (chat.kind === "backchannel" || !wide())) goBack();
}

export async function openDirect(botId: string) {
  const move = ++moves;
  const thread = await api.post<Thread>(`/api/bots/${botId}/direct`);
  if (move === moves && !document.querySelector("[role=dialog]")) enterThread(thread);
}

const chatOf = (element: Element | null) => element?.closest<HTMLElement>("[data-chat]")?.dataset.chat;
const chatButtons = () => [...document.querySelectorAll<HTMLElement>("[data-chat] button")];
export const chatPlace = (id: string) => chatButtons().findIndex((button) => chatOf(button) === id);

export function focusChat(id: string, place = 0) {
  if (document.activeElement !== document.body) return;
  const chats = chatButtons();
  (chats[chatPlace(id)] ?? chats[place] ?? chats.at(-1) ?? document.getElementById("new-bot"))?.focus();
}

function chatDeleted(id: string) {
  const { modal } = get();
  if (modal?.kind !== "delete" || modal.id !== id) return;
  set({ modal: null });
  toast(`“${modal.name}” was deleted`);
}

function lineIn(threadId?: string | null) {
  const { threads, openThreadId, unreadFrom } = get();
  return threads.find((t) => t.id === threadId)?.firstUnreadId ?? (threadId === openThreadId ? unreadFrom : undefined);
}

function catchUp() {
  if (document.hasFocus()) set({ unreadFrom: lineIn(get().openThreadId) });
  readWatched();
}

function readWatched() {
  const chat = get().threads.find((t) => t.id === get().openThreadId);
  if (chat?.firstUnreadId && !chat.markedUnread && !marking.has(chat.id) && document.hasFocus()) markRead(chat.id).catch(() => {});
}

export function markRead(threadId: string) {
  marking.get(threadId)?.finally(() => markRead(threadId)).catch(() => {});
  return api.post(`/api/threads/${threadId}/read`);
}

export function markUnread(threadId: string) {
  const request = api.post(`/api/threads/${threadId}/unread`).finally(() => marking.delete(threadId));
  marking.set(threadId, request);
  return request.catch((e) => {
    readWatched();
    throw e;
  });
}

export function enterThread(t: Thread) {
  set({ threads: upsert(get().threads, t).sort((a, b) => b.updatedAt - a.updatedAt) });
  openThread(t.id);
}

/** The focused element, or the trigger of the menu it sits in. */
function focusedOpener() {
  const active = document.activeElement;
  const menu = active?.closest("[role=menu]");
  const trigger = menu && document.getElementById(menu.getAttribute("aria-labelledby") ?? "");
  return (trigger ?? active) as HTMLElement | null;
}

export const openModal = (modal: Modal) => set({ modal, modalOpener: focusedOpener() });

export function focusOpener(fallbackId = "") {
  const { modalOpener } = get();
  modalOpener?.focus();
  const chat = chatOf(modalOpener);
  if (chat) focusChat(chat);
  if (document.activeElement === document.body) document.getElementById(fallbackId)?.focus();
}

export const closeModal = () => set({ modal: null });

export function openPage(page: Page) {
  moves++;
  const view: View = { thread: get().openThreadId ?? undefined, page };
  const opens = !get().page;
  if (opens) lastPageOpener = focusedOpener();
  write(view, opens);
  set({ page, pageOpener: lastPageOpener });
}

export function closePage() {
  if (window.navigation?.canGoBack) {
    closing = true;
    return void window.navigation.back();
  }
  write({ thread: get().openThreadId ?? undefined });
  restoreView();
}

export const panelFloats = () => !wide() || (document.querySelector("main")?.getBoundingClientRect().width ?? 0) < 680;
export const togglePanel = () => set({ panelOpen: !get().panelOpen });
export const closePanel = () => set({ panelOpen: false });

function savedSidebarCollapsed() {
  try {
    return localStorage.getItem("sidebarCollapsed") === "1";
  } catch {
    return false;
  }
}

export function toggleSidebar() {
  const sidebarCollapsed = !get().sidebarCollapsed;
  try {
    if (sidebarCollapsed) localStorage.setItem("sidebarCollapsed", "1");
    else localStorage.removeItem("sidebarCollapsed");
  } catch {}
  flushSync(() => set({ sidebarCollapsed }));
  document.getElementById("sidebar-toggle")?.focus();
}

export function openScreen(botId: string, take = false, surface?: ScreenSurface) {
  moves++;
  set({ screen: { botId, take, openedAt: Date.now(), surface } });
  if (get().page) closePage();
}

export const closeScreen = () => set({ screen: null });
export const backToDesk = () => set({ screen: null, panelOpen: true });

function savedAttachments(): Record<string, Attachment[]> {
  try {
    return JSON.parse(sessionStorage.getItem("attachments") ?? "{}");
  } catch {
    return {};
  }
}

export function updateAttachments(threadId: string, update: (files: Attachment[]) => Attachment[]) {
  const attachments = { ...get().attachments, [threadId]: update(get().attachments[threadId] ?? []) };
  sessionStorage.setItem("attachments", JSON.stringify(attachments));
  set({ attachments });
}

function countUpload(threadId: string, by: number) {
  set({ uploads: { ...get().uploads, [threadId]: (get().uploads[threadId] ?? 0) + by } });
}

export async function attachFiles(threadId: string, files: File[]) {
  countUpload(threadId, 1);
  try {
    const up = await api.upload(files);
    updateAttachments(threadId, (f) => [...f, ...up]);
  } finally {
    countUpload(threadId, -1);
  }
}

export function botById(id: string | null | undefined): Bot | undefined {
  return id ? get().bots.find((b) => b.id === id) : undefined;
}

export const isDirectWith = (t: Thread, botId: string) => t.kind === "direct" && t.memberIds.length === 1 && t.memberIds[0] === botId;

export function threadTitle(t: Thread, bots: Bot[]) {
  if (t.title) return t.title;
  const names = t.memberIds.map((id) => bots.find((b) => b.id === id)?.name ?? "Former bot");
  return names.join(", ") || "Empty group";
}
