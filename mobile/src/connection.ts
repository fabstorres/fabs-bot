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
let online = true;
let failures = 0;
let openedAt = 0;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let heartbeatTimer: ReturnType<typeof setTimeout> | undefined;
let keychain: Promise<unknown> = Promise.resolve();

function inOrder<T>(task: () => Promise<T>) {
  const run = keychain.then(task);
  keychain = run.catch(() => undefined);
  return run;
}

function newestOnly() {
  let last = 0;
  return () => {
    const mine = ++last;
    return () => mine === last;
  };
}

const nextAttempt = newestOnly();
const nextCheck = newestOnly();
const nextNetworkRead = newestOnly();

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
  AppState.addEventListener("change", (state) => state === "active" && void reconnect());
  Network.addNetworkStateListener((network) => onNetwork(network.isConnected !== false));
  const [raw] = await Promise.all([SecureStore.getItemAsync(KEY).catch(() => null), readNetwork()]);
  pc = readSaved(raw);
  if (raw && !pc) void erase();
  if (!pc) return set({ phase: "unpaired" });
  set({ phase: "paired", hostname: pc.hostname });
  resume();
}

async function readNetwork(stillWanted = () => true) {
  const current = nextNetworkRead();
  const network = await Network.getNetworkStateAsync().catch(() => null);
  if (current() && stillWanted()) online = network?.isConnected !== false;
}

function resume() {
  if (online) void open();
  else setConnection("offline");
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
  resume();
}

export async function disconnect() {
  const current = pc;
  if (!current) return true;
  stop();
  setConnection("connecting");
  if (!(await erase())) {
    pc = current;
    failures = 0;
    resume();
    return false;
  }
  reset({ phase: "unpaired", notice: null });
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

function forget(notice: string | null) {
  stop();
  void erase();
  reset({ phase: "unpaired", notice });
}

const removed = () => forget("This iPhone was removed on your PC. Scan a new pairing code to connect again.");

function closeSocket() {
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
  closeSocket();
  if (openedAt && Date.now() - openedAt >= STABLE_MS) failures = 0;
  openedAt = 0;
  if (!pc || !online) return;
  setConnection("connecting");
  clearTimeout(retryTimer);
  retryTimer = setTimeout(open, retryDelay(failures++, Math.random()));
}

function goOffline() {
  nextAttempt();
  clearTimeout(retryTimer);
  closeSocket();
  setConnection("offline");
}

function onNetwork(connected: boolean) {
  nextNetworkRead();
  const changed = connected !== online;
  online = connected;
  if (changed) refresh();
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
  if (!pc || !online) return;
  const { origin, token } = pc;
  const res = await request(origin, "/api/host", {}, token).catch(() => null);
  if (!current()) return;
  if (res?.status === 401) return removed();
  if (!res?.ok) return lose();
  const host = res.body as HostInfo | null;
  if (host?.hostname && host.hostname !== pc.hostname) {
    pc = { ...pc, hostname: host.hostname };
    save(pc).catch(() => undefined);
    set({ hostname: host.hostname });
  }
  const ws = new WebSocket(`${origin.replace(/^http/, "ws")}/ws`, null, { headers: { Authorization: `Bearer ${token}` } });
  socket = ws;
  watch(ws, FIRST_BEAT_MS);
  ws.onopen = () => {
    if (socket === ws) openedAt = Date.now();
  };
  ws.onmessage = (message) => {
    const event = socket === ws ? parse(message.data) : null;
    if (event?.type === "heartbeat") watch(ws, 2 * event.everyMs + HEARTBEAT_SLACK_MS);
    else if (event) apply(event);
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

export async function reconnect() {
  const current = nextAttempt();
  await readNetwork(current);
  if (current()) refresh();
}

function refresh() {
  if (!pc) return;
  if (!online) return goOffline();
  if (socket && useStore.getState().connection === "connected") return void check(socket, pc);
  failures = 0;
  void open();
}
