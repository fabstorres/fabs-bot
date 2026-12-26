import * as Network from "expo-network";
import * as SecureStore from "expo-secure-store";
import { AppState } from "react-native";
import type { Device, HostInfo, ServerEvent } from "../../shared/types";
import { request } from "./http";
import { PROBLEMS, readPairingLink, redeem } from "./pairing";
import { apply, reset, setConnection, useStore } from "./store";

type SavedPc = { origin: string; token: string; hostname: string | null };

const KEY = "pc";
const RETRY_BASE_MS = 1_000;
const RETRY_MAX_MS = 30_000;
const STABLE_MS = 30_000;
const FIRST_BEAT_MS = 15_000;
const HEARTBEAT_SLACK_MS = 5_000;
const DEVICE_REMOVED = 1008;

const set = useStore.setState;

let pc: SavedPc | null = null;
let socket: WebSocket | null = null;
let online: boolean | null = null;
let failures = 0;
let openedAt = 0;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let heartbeatTimer: ReturnType<typeof setTimeout> | undefined;
let keychain: Promise<unknown> = Promise.resolve();
const listeners = new Set<(event: ServerEvent) => void>();
const forgotten = new Set<() => void>();

function inOrder<T>(task: () => Promise<T>) {
  const run = keychain.then(task);
  keychain = run.catch(() => undefined);
  return run;
}

export function newestOnly() {
  let last = 0;
  return () => {
    const mine = ++last;
    return () => mine === last;
  };
}

const nextAttempt = newestOnly();
const nextCheck = newestOnly();
const nextPairing = newestOnly();
const nextSession = newestOnly();
let samePairing = nextPairing();
let sameSession = nextSession();

const save = (saved: SavedPc) => inOrder(() => SecureStore.setItemAsync(KEY, JSON.stringify(saved), { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY }));
const erase = () => inOrder(() => SecureStore.deleteItemAsync(KEY)).then(() => true, () => false);

function readSaved(raw: string | null): SavedPc | null {
  try {
    const saved = JSON.parse(raw ?? "null");
    const valid = typeof saved?.origin === "string" && /^https?:\/\/[^/]+$/.test(saved.origin) && typeof saved.token === "string" && saved.token !== "";
    return valid ? { origin: saved.origin, token: saved.token, hostname: typeof saved.hostname === "string" ? saved.hostname : null } : null;
  } catch {
    return null;
  }
}

export async function start() {
  AppState.addEventListener("change", (state) => state === "active" && reconnect());
  Network.addNetworkStateListener((network) => onNetwork(network.isConnected !== false));
  const [raw, network] = await Promise.all([SecureStore.getItemAsync(KEY).catch(() => null), Network.getNetworkStateAsync().catch(() => null)]);
  online ??= network?.isConnected !== false;
  pc = readSaved(raw);
  if (raw && !pc) void erase();
  if (!pc) return set({ phase: "unpaired" });
  set({ phase: "paired", hostname: pc.hostname });
  if (!online) setConnection("offline");
  void open();
}

export async function pair(text: string) {
  if (useStore.getState().pairing) return;
  const link = readPairingLink(text);
  if (typeof link === "string") return set({ notice: PROBLEMS[link] });
  set({ pairing: true, notice: null });
  const result = await redeem(link);
  if (typeof result === "string") return set({ pairing: false, notice: PROBLEMS[result] });
  const next = { origin: link.origin, token: result.token, hostname: null };
  const saved = await save(next).then(() => true, () => false);
  if (!saved) {
    set({ pairing: false, notice: PROBLEMS["not-saved"] });
    return removeDevice(next);
  }
  pc = next;
  failures = 0;
  reset({ phase: "paired", pairing: false });
  void open();
}

export async function disconnect() {
  const current = pc;
  if (!current) return true;
  stop();
  setConnection("connecting");
  if (!(await erase())) {
    pc = current;
    failures = 0;
    void open();
    return false;
  }
  unpair(null);
  void removeDevice(current);
  return true;
}

async function removeDevice({ origin, token }: SavedPc) {
  const res = await request(origin, "/api/devices", {}, token).catch(() => null);
  const devices = res?.ok && Array.isArray(res.body) ? (res.body as Device[]) : [];
  const mine = devices.find((d) => d.current);
  if (mine) await request(origin, `/api/devices/${mine.id}`, { method: "DELETE" }, token).catch(() => null);
}

function stop() {
  nextAttempt();
  pc = null;
  clearTimeout(retryTimer);
  closeSocket();
}

function unpair(notice: string | null) {
  samePairing = nextPairing();
  sameSession = nextSession();
  for (const listener of forgotten) listener();
  reset({ phase: "unpaired", notice });
}

function forget(notice: string | null) {
  stop();
  void erase();
  unpair(notice);
}

const removed = () => forget("This iPhone was removed on your PC. Scan a new pairing code to connect again.");

function closeSocket() {
  sameSession = nextSession();
  clearTimeout(heartbeatTimer);
  if (!socket) return;
  socket.onopen = null;
  socket.onmessage = null;
  socket.onclose = null;
  socket.close();
  socket = null;
}

function retryDelay(previousFailures: number, random: number) {
  const ceiling = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** (previousFailures + 1));
  return Math.round(ceiling / 2 + (ceiling / 2) * random);
}

function lose() {
  nextAttempt();
  closeSocket();
  if (openedAt && Date.now() - openedAt >= STABLE_MS) failures = 0;
  openedAt = 0;
  if (!pc) return;
  setConnection(online ? "connecting" : "offline");
  clearTimeout(retryTimer);
  retryTimer = setTimeout(open, retryDelay(failures++, Math.random()));
}

function onNetwork(connected: boolean) {
  const changed = connected !== online;
  online = connected;
  if (!changed) return;
  if (connected) reconnect();
  else lose();
}

function parse(data: unknown) {
  try {
    return JSON.parse(String(data)) as ServerEvent;
  } catch {
    return null;
  }
}

function watch(ws: WebSocket, ms: number) {
  clearTimeout(heartbeatTimer);
  heartbeatTimer = setTimeout(() => socket === ws && lose(), ms);
}

async function open() {
  const current = nextAttempt();
  clearTimeout(retryTimer);
  closeSocket();
  if (!pc) return;
  const { origin, token } = pc;
  const res = await request(origin, "/api/host", {}, token).catch(() => null);
  if (!current()) return;
  if (res) online = true;
  if (res?.status === 401) return removed();
  if (!res?.ok) return lose();
  const host = res.body as HostInfo | null;
  if (host?.hostname && host.hostname !== pc.hostname) {
    pc = { ...pc, hostname: host.hostname };
    save(pc).catch(() => undefined);
    set({ hostname: host.hostname });
  }
  if (host?.version) set({ version: host.version });
  const ws = new WebSocket(`${origin.replace(/^http/, "ws")}/ws`, null, { headers: { Authorization: `Bearer ${token}` } });
  socket = ws;
  watch(ws, FIRST_BEAT_MS);
  ws.onopen = () => {
    if (socket === ws) openedAt = Date.now();
  };
  ws.onmessage = (message) => {
    const event = socket === ws ? parse(message.data) : null;
    if (event?.type === "heartbeat") watch(ws, 2 * event.everyMs + HEARTBEAT_SLACK_MS);
    else if (event) {
      if (event.type === "hello") sameSession = nextSession();
      apply(event);
      for (const listener of listeners) listener(event);
    }
    if (event?.type === "hello") setConnection("connected");
  };
  ws.onclose = (event) => {
    if (socket !== ws) return;
    socket = null;
    if (event.code === DEVICE_REMOVED) removed();
    else lose();
  };
}

async function check(ws: WebSocket, { origin, token }: SavedPc) {
  const current = nextCheck();
  const res = await request(origin, "/api/host", {}, token).catch(() => null);
  if (!current() || socket !== ws) return;
  if (res?.status === 401) removed();
  else if (!res?.ok) lose();
}

export const currentPc = () => pc;

export const currentPairing = () => samePairing;

export const currentSession = () => sameSession;

export const onServerEvent = (listener: (event: ServerEvent) => void) => void listeners.add(listener);

export const onForget = (listener: () => void) => void forgotten.add(listener);

export function reconnect() {
  if (!pc) return;
  if (socket && useStore.getState().connection === "connected") return void check(socket, pc);
  failures = 0;
  void open();
}
