import { useFocusEffect } from "expo-router";
import { Alert } from "react-native";
import { create } from "zustand";
import { LIMITS_PROVIDERS } from "../../shared/limits";
import type { Device, LimitsProviderId, ProviderInfo, ProviderLimits } from "../../shared/types";
import { api, UNREACHABLE, type ApiError } from "./api";
import { currentPairing, currentSession, onForget, onServerEvent, reconnect } from "./connection";
import { useStore, type Connection } from "./store";

export type Loaded<T> = { data?: T; problem?: string };
type Data = { devices: Device[]; providers: ProviderInfo[] } & Record<LimitsProviderId, ProviderLimits>;
type Settings = { [K in keyof Data]: Loaded<Data[K]> } & { refreshing: boolean };

const NOTHING: Settings = { devices: {}, providers: {}, claude: {}, codex: {}, agy: {}, refreshing: false };
const TIMEOUT_MS = 30_000;
const PC_CACHE_MS = 60_000;
const DAY_MS = 86_400_000;
const DROPPED = "The connection to your PC dropped.";
const LIMITS_IDS = Object.keys(LIMITS_PROVIDERS) as LimitsProviderId[];

export const useSettings = create<Settings>(() => NOTHING);

const set = useSettings.setState;
const get = useSettings.getState;

let opened = false;
let resetTimer: ReturnType<typeof setTimeout> | undefined;
let latest: Partial<Record<keyof Data, object>> = {};

export function unreachable({ connection, offlineShown }: { connection: Connection; offlineShown: boolean }) {
  if (connection === "offline") return "This iPhone is offline.";
  return offlineShown ? UNREACHABLE : null;
}

const connected = () => useStore.getState().connection === "connected";

const show = (key: keyof Data, change: Loaded<unknown>) => set((s) => ({ ...s, [key]: { ...s[key], ...change } }));

async function load(key: keyof Data, path: string) {
  if (!opened) return false;
  const session = currentSession();
  const turn = {};
  latest[key] = turn;
  const current = () => session() && latest[key] === turn;
  show(key, { problem: undefined });
  const loaded = await api<unknown>(path, { timeoutMs: TIMEOUT_MS }).then(
    (data) => ({ data }),
    (e: Error) => ({ problem: e.message }),
  );
  if (current()) show(key, loaded);
  return current();
}

const loadDevices = () => load("devices", "/api/devices");

export const limitsProviders = (providers: ProviderInfo[]) => LIMITS_IDS.filter((id) => providers.some((p) => p.id === id && p.installed && p.settings.enabled));

async function loadLimits(query: string) {
  if (!(await load("providers", `/api/providers${query}`))) return false;
  const used = await Promise.all(limitsProviders(get().providers.data ?? []).map((id) => load(id, `/api/providers/${id}/limits${query}`)));
  return used.every(Boolean);
}

function reloadAfterReset() {
  clearTimeout(resetTimer);
  const resets = LIMITS_IDS.flatMap((id) => get()[id].data?.windows ?? []).map((w) => w.resetsAt ?? 0).filter((at) => at > Date.now());
  const wait = Math.min(...resets) - Date.now() + PC_CACHE_MS;
  if (wait < DAY_MS) resetTimer = setTimeout(() => connected() && void loadSettings(), wait);
}

async function loadSettings() {
  const fresh = get().refreshing;
  void loadDevices();
  if (!(await loadLimits(fresh ? "?refresh=1" : ""))) return;
  if (fresh) set({ refreshing: false });
  reloadAfterReset();
}

export async function refreshSettings() {
  set({ refreshing: true });
  reconnect();
  if (connected()) await loadSettings();
}

onServerEvent((e) => {
  if (!opened) return;
  if (e.type === "hello") void loadSettings();
  if (e.type === "devices") void loadDevices();
});

function clear() {
  latest = {};
  clearTimeout(resetTimer);
  set(NOTHING);
}

onForget(clear);

export function openSettings() {
  opened = true;
  if (connected()) void loadSettings();
  return () => {
    opened = false;
    clear();
  };
}

export const useOpenSettings = () => useFocusEffect(openSettings);

async function isPaired(id: string) {
  const list = get().devices.data;
  if (list && !list.some((d) => d.id === id)) return false;
  try {
    return (await api<Device[]>("/api/devices")).some((d) => d.id === id);
  } catch (e) {
    return (e as ApiError).status === 401 ? false : null;
  }
}

export async function removeDevice({ id, label }: Device) {
  const failed = (reason: string) => Alert.alert(`Couldn't remove ${label}`, reason);
  if (!connected()) return failed(unreachable(useStore.getState()) ?? "Still reconnecting to your PC. Try again in a moment.");
  const same = currentPairing();
  const error = await api(`/api/devices/${id}`, { method: "DELETE" }).then(() => null, (e: ApiError) => e);
  if (!same()) return;
  if (error && error.status !== 404 && error.status !== 401) {
    const paired = await isPaired(id);
    if (!same()) return;
    if (paired) failed(error.status ? error.message : `${DROPPED} Try again.`);
    if (paired === null) Alert.alert(`Couldn't confirm that ${label} was removed`, `${DROPPED} Check the list once it's back.`);
  }
  await loadDevices();
}
