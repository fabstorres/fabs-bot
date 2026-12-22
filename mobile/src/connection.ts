import * as Network from "expo-network";
import * as SecureStore from "expo-secure-store";
import { AppState } from "react-native";
import type { Device, HostInfo, ServerEvent } from "../../shared/types";
import { request } from "./http";
import { PROBLEMS, readPairingLink, redeem } from "./pairing";
import { apply, EMPTY, setConnection, useStore } from "./store";

type SavedPc = { origin: string; token: string; hostname: string | null };

const KEY = "pc";
const RETRY_BASE_MS = 1_000;
const RETRY_MAX_MS = 30_000;
const HEARTBEAT_SLACK_MS = 5_000;
const DEVICE_REMOVED = 1008;

const set = useStore.setState;

let pc: SavedPc | null = null;
let socket: WebSocket | null = null;
let latest = 0;
let failures = 0;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let heartbeatTimer: ReturnType<typeof setTimeout> | undefined;

const save = (saved: SavedPc) => SecureStore.setItemAsync(KEY, JSON.stringify(saved), { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY });

export async function start() {
  AppState.addEventListener("change", (state) => state === "active" && reconnect());
  Network.addNetworkStateListener((network) => (network.isConnected ? reconnect() : pc && setConnection("offline")));
  const raw = await SecureStore.getItemAsync(KEY).catch(() => null);
  pc = raw ? (JSON.parse(raw) as SavedPc) : null;
  if (!pc) return set({ phase: "unpaired" });
  set({ phase: "paired", hostname: pc.hostname });
  void open();
}

export async function pair(text: string) {
  const link = readPairingLink(text);
  if (typeof link === "string") return set({ notice: PROBLEMS[link] });
  set({ pairing: true, notice: null });
  const problem = await redeem(link);
  if (typeof problem === "string") return set({ pairing: false, notice: PROBLEMS[problem] });
  pc = { origin: link.origin, token: problem.token, hostname: null };
  await save(pc);
  failures = 0;
  set({ ...EMPTY, phase: "paired", pairing: false });
  void open();
}

export async function disconnect() {
  const current = pc;
  forget(null);
  if (!current) return;
  const devices = await request(current.origin, "/api/devices", {}, current.token)
    .then((r) => (r.ok ? (r.json() as Promise<Device[]>) : []))
    .catch(() => []);
  const mine = devices.find((d) => d.current);
  if (mine) await request(current.origin, `/api/devices/${mine.id}`, { method: "DELETE" }, current.token).catch(() => null);
}

function forget(notice: string | null) {
  latest++;
  pc = null;
  clearTimeout(retryTimer);
  clearTimeout(heartbeatTimer);
  closeSocket();
  void SecureStore.deleteItemAsync(KEY);
  set({ ...EMPTY, phase: "unpaired", notice });
}

const removed = () => forget("This iPhone was removed on your PC. Scan a new pairing code to connect again.");

function closeSocket() {
  if (!socket) return;
  socket.onclose = null;
  socket.close();
  socket = null;
}

function retryDelay(previousFailures: number, random: number) {
  const ceiling = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** (previousFailures + 1));
  return Math.round(ceiling / 2 + (ceiling / 2) * random);
}

function lose() {
  setConnection("connecting");
  clearTimeout(retryTimer);
  retryTimer = setTimeout(open, retryDelay(failures++, Math.random()));
}

function drop() {
  clearTimeout(heartbeatTimer);
  closeSocket();
  lose();
}

async function open() {
  const id = ++latest;
  clearTimeout(retryTimer);
  closeSocket();
  if (!pc) return;
  const { origin, token } = pc;
  const res = await request(origin, "/api/host", {}, token).catch(() => null);
  if (id !== latest) return;
  if (res?.status === 401) return removed();
  if (!res?.ok) return lose();
  const host = (await res.json().catch(() => null)) as HostInfo | null;
  if (id !== latest) return;
  if (host?.hostname && host.hostname !== pc.hostname) {
    pc = { ...pc, hostname: host.hostname };
    void save(pc);
    set({ hostname: host.hostname });
  }
  const ws = new WebSocket(`${origin.replace(/^http/, "ws")}/ws`, null, { headers: { Authorization: `Bearer ${token}` } });
  socket = ws;
  ws.onopen = () => {
    failures = 0;
    setConnection("connected");
  };
  ws.onmessage = (message) => {
    const event = JSON.parse(String(message.data)) as ServerEvent;
    if (event.type === "heartbeat") expectHeartbeat(ws, event.everyMs);
    else apply(event);
  };
  ws.onclose = (event) => {
    if (socket !== ws) return;
    socket = null;
    if (event.code === DEVICE_REMOVED) removed();
    else drop();
  };
}

function expectHeartbeat(ws: WebSocket, everyMs: number) {
  clearTimeout(heartbeatTimer);
  heartbeatTimer = setTimeout(() => socket === ws && drop(), 2 * everyMs + HEARTBEAT_SLACK_MS);
}

export function reconnect() {
  if (!pc) return;
  failures = 0;
  void open();
}
