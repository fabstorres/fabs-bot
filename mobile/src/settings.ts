import { useFocusEffect } from "expo-router";
import { Alert } from "react-native";
import { create } from "zustand";
import { LIMITS_PROVIDERS } from "../../shared/limits";
import type { Device, LimitsProviderId, ProviderInfo, ProviderLimits } from "../../shared/types";
import { api, ApiError } from "./api";
import { currentPairing, onForget, onServerEvent } from "./connection";

export type Loaded<T> = { data?: T; problem?: string };
type Data = { devices: Device[]; providers: ProviderInfo[] } & Record<LimitsProviderId, ProviderLimits>;
type Settings = { [K in keyof Data]: Loaded<Data[K]> };

const NOTHING: Settings = { devices: {}, providers: {}, claude: {}, codex: {}, agy: {} };
const TIMEOUT_MS = 30_000;
const LIMITS_IDS = Object.keys(LIMITS_PROVIDERS) as LimitsProviderId[];

export const useSettings = create<Settings>(() => NOTHING);

const set = useSettings.setState;
const get = useSettings.getState;

let opened = false;
let latest: Partial<Record<keyof Data, object>> = {};

async function load<K extends keyof Data>(key: K, path: string) {
  const turn = {};
  latest[key] = turn;
  const loaded = await api<Data[K]>(path, { timeoutMs: TIMEOUT_MS }).then(
    (data) => ({ data }),
    (e: Error) => ({ data: get()[key].data, problem: e.message }),
  );
  if (opened && latest[key] === turn) set((s) => ({ ...s, [key]: loaded }));
}

const loadDevices = () => load("devices", "/api/devices");

export const limitsProviders = (providers: ProviderInfo[]) => LIMITS_IDS.filter((id) => providers.some((p) => p.id === id && p.installed && p.settings.enabled));

async function loadLimits(query: string) {
  await load("providers", `/api/providers${query}`);
  await Promise.all(limitsProviders(get().providers.data ?? []).map((id) => load(id, `/api/providers/${id}/limits${query}`)));
}

const loadSettings = (query = "") => Promise.all([loadDevices(), loadLimits(query)]);

export const refreshSettings = () => loadSettings("?refresh=1");

onServerEvent((e) => {
  if (!opened) return;
  if (e.type === "hello") void loadSettings();
  if (e.type === "devices") void loadDevices();
});

function clear() {
  latest = {};
  set(NOTHING);
}

onForget(clear);

export function openSettings() {
  opened = true;
  void loadSettings();
  return () => {
    opened = false;
    clear();
  };
}

export const useOpenSettings = () => useFocusEffect(openSettings);

export async function removeDevice({ id, label }: Device) {
  const same = currentPairing();
  try {
    await api(`/api/devices/${id}`, { method: "DELETE" });
  } catch (e) {
    const gone = e instanceof ApiError && (e.status === 404 || e.status === 401);
    if (same() && !gone) Alert.alert(`Couldn't remove ${label}`, (e as Error).message);
  }
  if (same()) await loadDevices();
}
