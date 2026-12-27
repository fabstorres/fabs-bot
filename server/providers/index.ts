import { homedir } from "node:os";
import { ENV_NAME, type ProviderId, type ProviderInfo, type ProviderSettings } from "../../shared/types";
import { publish } from "../bus";
import { getSetting, setSetting } from "../db";
import { agy } from "./agy";
import { claude } from "./claude";
import { codex } from "./codex";
import { cursor } from "./cursor";
import { opencode } from "./others";
import { childEnv, which } from "./spawn";
import type { Launch, Provider, ProviderAccount } from "./types";

export const providers: Record<ProviderId, Provider> = { claude, codex, cursor, opencode, agy };

export const isProviderId = (id: string): id is ProviderId => Object.hasOwn(providers, id);

const DEFAULT_SETTINGS: ProviderSettings = { enabled: true, displayName: "", binaryPath: "", launchArgs: "", defaultModel: "", env: {} };

export function providerSettings(id: ProviderId): ProviderSettings {
  const saved = getSetting(`provider.${id}`);
  return { ...DEFAULT_SETTINGS, ...(saved ? JSON.parse(saved) : {}) };
}

export function launchFor(id: ProviderId): Launch {
  const settings = providerSettings(id);
  return {
    bin: settings.binaryPath.replace(/^~(?=\/|$)/, homedir()) || providers[id].bin,
    args: settings.launchArgs.split(/\s+/).filter(Boolean),
    env: settings.env,
  };
}

const VERSION_DEADLINE_MS = 5000;

async function readVersion(path: string, env: Record<string, string>): Promise<string> {
  const proc = Bun.spawn([path, "--version"], { env, stdout: "pipe", stderr: "ignore" });
  const stdout = proc.stdout.getReader();
  const deadline = setTimeout(() => {
    proc.kill("SIGKILL");
    void stdout.cancel();
  }, VERSION_DEADLINE_MS);
  const decoder = new TextDecoder();
  let text = "";
  try {
    for (let chunk = await stdout.read(); !chunk.done; chunk = await stdout.read()) text += decoder.decode(chunk.value, { stream: true });
  } finally {
    clearTimeout(deadline);
  }
  return text;
}

let lastCheck = 0;

async function inspect(p: Provider): Promise<ProviderInfo> {
  const checkedAt = (lastCheck = Math.max(Date.now(), lastCheck + 1));
  const launch = launchFor(p.id);
  const path = p.signIn ? null : which(launch.bin);
  const installed = !!path || !!p.signIn;
  let version = p.version ?? "";
  if (path) {
    try {
      const line = (await readVersion(path, { ...childEnv, ...launch.env })).trim().split("\n")[0] ?? "";
      version = line.match(/\d+\.\d+[\w.+-]*/)?.[0] ?? line;
    } catch {}
  }
  return {
    id: p.id,
    label: p.label,
    bin: p.bin,
    path,
    installed,
    version,
    supportsTools: p.supportsTools,
    requiresModel: !!p.requiresModel,
    note: p.note,
    models: installed && p.listModels ? await p.listModels(launch) : p.models,
    settings: providerSettings(p.id),
    signIn: p.signIn?.status(),
    checkedAt,
  };
}

const signInStates = (list: ProviderInfo[]) => list.map((p) => p.signIn?.state).join();

let cache: ProviderInfo[] | null = null;
let probing: Promise<ProviderInfo[]> | null = null;

export async function providerInfo(refresh = false): Promise<ProviderInfo[]> {
  if (cache && !refresh) return cache;
  probing ??= Promise.all(Object.values(providers).map(inspect))
    .then((list) => {
      const changed = cache && signInStates(cache) !== signInStates(list);
      cache = list;
      if (changed) publish({ type: "providers" });
      return list;
    })
    .finally(() => (probing = null));
  return probing;
}

async function recheck(id: ProviderId): Promise<ProviderInfo> {
  await probing;
  const info = await inspect(providers[id]);
  if (cache) cache = cache.map((p) => (p.id === id && p.checkedAt <= info.checkedAt ? info : p));
  return info;
}

async function recheckEverywhere(id: ProviderId): Promise<ProviderInfo> {
  const info = await recheck(id);
  publish({ type: "providers" });
  return info;
}

export async function startSignIn(id: ProviderId, account: ProviderAccount): Promise<ProviderInfo> {
  await account.start(() => void recheckEverywhere(id));
  return recheckEverywhere(id);
}

export async function signOut(id: ProviderId, account: ProviderAccount): Promise<ProviderInfo> {
  await account.forget();
  return recheckEverywhere(id);
}

export async function updateProvider(id: ProviderId, patch: Partial<ProviderSettings>): Promise<ProviderInfo> {
  const next = providerSettings(id);
  if (typeof patch.enabled === "boolean") next.enabled = patch.enabled;
  for (const key of ["displayName", "binaryPath", "launchArgs", "defaultModel"] as const) {
    const value = patch[key];
    if (typeof value === "string") next[key] = value.trim();
  }
  if (patch.env && typeof patch.env === "object") {
    next.env = Object.fromEntries(Object.entries(patch.env).filter(([name, value]) => ENV_NAME.test(name) && typeof value === "string"));
  }
  setSetting(`provider.${id}`, JSON.stringify(next));
  return recheck(id);
}
