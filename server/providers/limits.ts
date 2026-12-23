import { tmpdir } from "node:os";
import type { LimitsProviderId, ProviderLimits, UsageWindow } from "../../shared/types";
import { VERSION } from "../config";
import { launchFor, providers } from "./index";
import type { Launch } from "./types";
import { childEnv, parseJson, spawnLines, which } from "./spawn";

type Probe = Omit<ProviderLimits, "provider" | "checkedAt">;
type Peer = { send: (message: object) => void; reply: (match: (message: any) => boolean) => Promise<any> };

const PROBE_TIMEOUT_MS = 15_000;
const CACHE_MS = 60_000;
const SESSION_MINS = 5 * 60;
const WEEK_MINS = 7 * 24 * 60;
const MONTH_MINS = 30 * 24 * 60;
const AGY_WINDOWS = { "5h": { label: "Session", mins: SESSION_MINS }, weekly: { label: "Weekly", mins: WEEK_MINS } };

export const isLimitsProviderId = (id: string): id is LimitsProviderId => id === "claude" || id === "codex" || id === "agy";

async function converse<T>(id: LimitsProviderId, cmd: string[], env: Record<string, string>, script: (peer: Peer) => Promise<T>): Promise<T> {
  const label = providers[id].label;
  const proc = Bun.spawn(cmd, { cwd: tmpdir(), env: { ...childEnv, ...env }, stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  const waiting = new Set<{ match: (message: any) => boolean; resolve: (message: any) => void }>();
  let stderr = "";

  const errPump = (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of proc.stderr) stderr = (stderr + decoder.decode(chunk, { stream: true })).slice(-2000);
  })();
  const outPump = (async () => {
    const decoder = new TextDecoder();
    let buf = "";
    for await (const chunk of proc.stdout) {
      buf += decoder.decode(chunk, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const message = parseJson(buf.slice(0, nl));
        buf = buf.slice(nl + 1);
        if (!message) continue;
        for (const w of waiting) {
          if (!w.match(message)) continue;
          waiting.delete(w);
          w.resolve(message);
        }
      }
    }
  })();

  const peer: Peer = {
    send: (message) => {
      proc.stdin.write(JSON.stringify(message) + "\n");
      proc.stdin.flush();
    },
    reply: (match) => new Promise((resolve) => waiting.add({ match, resolve })),
  };
  const died = Promise.all([proc.exited, outPump, errPump]).then(() => {
    const last = stderr.trim().split("\n").pop()?.trim();
    throw new Error(last ? `${label} stopped: ${last}` : `${label} stopped before it reported usage.`);
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} didn't report usage within ${PROBE_TIMEOUT_MS / 1000}s.`)), PROBE_TIMEOUT_MS);
  });
  died.catch(() => {});

  try {
    return await Promise.race([script(peer), died, timeout]);
  } finally {
    clearTimeout(timer);
    proc.kill();
    const force = setTimeout(() => proc.kill("SIGKILL"), 3000);
    void proc.exited.then(() => clearTimeout(force));
  }
}

const planName = (plan: unknown) => (typeof plan === "string" && plan ? plan[0]!.toUpperCase() + plan.slice(1).replace(/_/g, " ") : undefined);

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

function percentOf(used: unknown, limit: unknown) {
  return finite(used) && finite(limit) && used >= 0 && limit > 0 ? (used / limit) * 100 : undefined;
}

function usageWindow(id: string, label: string, usedPercent: unknown, resetsAt: number | undefined, durationMins?: number): UsageWindow[] {
  if (!finite(usedPercent)) return [];
  return [{ id, label, usedPercent, ...(resetsAt ? { resetsAt } : {}), ...(durationMins ? { durationMins } : {}) }];
}

function fromIso(value: unknown) {
  const ms = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(ms) ? ms : undefined;
}

const fromSeconds = (value: unknown) => (finite(value) && value > 0 ? value * 1000 : undefined);

function claudeExtraUsage(limits: any) {
  const spend = limits.spend;
  if (spend?.enabled && spend.used?.currency === spend.limit?.currency && spend.used?.exponent === spend.limit?.exponent) {
    const percent = percentOf(spend.used?.amount_minor, spend.limit?.amount_minor);
    if (percent !== undefined) return percent;
  }
  const extra = limits.extra_usage;
  if (!extra?.is_enabled) return undefined;
  return percentOf(extra.used_credits, extra.monthly_limit) ?? extra.utilization;
}

export function claudeUsage(usage: any): Probe {
  const plan = planName(usage?.subscription_type);
  const limits = usage?.rate_limits;
  if (!usage?.rate_limits_available || !limits) return { status: "unavailable", plan, windows: [] };
  const scoped = Array.isArray(limits.model_scoped) ? limits.model_scoped : [];
  return {
    status: "ok",
    plan,
    windows: [
      ...usageWindow("five_hour", "Session", limits.five_hour?.utilization, fromIso(limits.five_hour?.resets_at), SESSION_MINS),
      ...usageWindow("seven_day", "Weekly", limits.seven_day?.utilization, fromIso(limits.seven_day?.resets_at), WEEK_MINS),
      ...scoped.flatMap((m: any) =>
        typeof m?.display_name === "string" ? usageWindow(`seven_day_${m.display_name}`, `Weekly · ${m.display_name}`, m.utilization, fromIso(m.resets_at), WEEK_MINS) : [],
      ),
      ...usageWindow("extra_usage", "Extra usage", claudeExtraUsage(limits), undefined),
    ],
  };
}

function codexLabel(mins: number) {
  if (mins >= MONTH_MINS) return "Monthly";
  if (mins >= WEEK_MINS) return "Weekly";
  return "Session";
}

function codexCredits(credits: any) {
  if (credits?.unlimited) return "Unlimited";
  const balance = Number(credits?.balance);
  return credits?.hasCredits && Number.isFinite(balance) ? balance.toFixed(2) : undefined;
}

export function codexUsage(result: any): Probe {
  const snapshot = result?.rateLimitsByLimitId?.codex ?? result?.rateLimits;
  const monthlyPlan = snapshot?.planType === "free" || snapshot?.planType === "go";
  const slots = [
    ["primary", snapshot?.primary, monthlyPlan ? MONTH_MINS : SESSION_MINS],
    ["secondary", snapshot?.secondary, WEEK_MINS],
  ] as const;
  const expiries = (result?.rateLimitResetCredits?.credits ?? [])
    .filter((c: any) => c?.status === "available" && finite(c.expiresAt))
    .map((c: any) => c.expiresAt as number);
  const resets = result?.rateLimitResetCredits;
  return {
    status: "ok",
    plan: planName(snapshot?.planType),
    windows: slots.flatMap(([id, w, fallback]) => {
      const mins = finite(w?.windowDurationMins) ? w.windowDurationMins : fallback;
      return usageWindow(id, codexLabel(mins), w?.usedPercent, fromSeconds(w?.resetsAt), mins);
    }),
    credits: codexCredits(snapshot?.credits),
    ...(finite(resets?.availableCount)
      ? { resetCredits: { available: resets.availableCount, ...(expiries.length ? { nextExpiresAt: fromSeconds(Math.min(...expiries)) } : {}) } }
      : {}),
  };
}

const usedFromLeft = (fraction: unknown) => (finite(fraction) ? (1 - Math.min(1, Math.max(0, fraction))) * 100 : undefined);

export function agyLimits(report: any): Probe {
  const groups = report?.command?.data?.groups;
  if (!Array.isArray(groups)) throw new Error("Fabs Bot couldn't read Antigravity CLI's usage report.");
  return {
    status: "ok",
    windows: groups.flatMap((g: any) =>
      Object.entries(AGY_WINDOWS).flatMap(([window, { label, mins }]) => {
        const bucket = Array.isArray(g?.buckets) ? g.buckets.find((b: any) => b?.window === window) : undefined;
        if (typeof g?.name !== "string" || !bucket) return [];
        const used = usedFromLeft(bucket.remaining_fraction);
        return usageWindow(`${g.name}:${window}`, label, used, fromIso(bucket.reset_time), mins).map((w) => ({ ...w, group: g.name }));
      }),
    ),
  };
}

async function probeClaude(bin: string, launch: Launch): Promise<Probe> {
  const cmd = [bin, ...launch.args, "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"];
  return converse("claude", cmd, launch.env, async (peer) => {
    const answer = (requestId: string) => peer.reply((m) => m.type === "control_response" && m.response?.request_id === requestId);
    const request = async (requestId: string, request: object) => {
      peer.send({ type: "control_request", request_id: requestId, request });
      const { response } = await answer(requestId);
      if (response.subtype === "error") throw new Error(response.error || "Claude Code couldn't read usage.");
      return response.response;
    };
    await request("init", { subtype: "initialize" });
    return claudeUsage(await request("usage", { subtype: "get_usage", skip_behaviors: true }));
  });
}

async function probeCodex(bin: string, launch: Launch): Promise<Probe> {
  return converse("codex", [bin, "app-server"], launch.env, async (peer) => {
    let next = 0;
    const request = async (method: string, params?: object) => {
      const id = ++next;
      peer.send({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) });
      const reply = await peer.reply((m) => m.id === id && ("result" in m || "error" in m));
      if (reply.error) throw new Error(reply.error.message || `Codex couldn't answer ${method}.`);
      return reply.result;
    };
    await request("initialize", { clientInfo: { name: "fabs-bot", version: VERSION } });
    peer.send({ jsonrpc: "2.0", method: "initialized" });
    const account = await request("account/read", {});
    if (!account?.account || account.account.type === "apiKey") return { status: "unavailable", windows: [] };
    return codexUsage(await request("account/rateLimits/read"));
  });
}

async function probeAgy(bin: string, launch: Launch): Promise<Probe> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), PROBE_TIMEOUT_MS);
  const lines: string[] = [];
  const run = spawnLines({ cmd: [bin, "usage", "--json"], cwd: tmpdir(), env: launch.env, signal: ctrl.signal, onLine: (line) => lines.push(line) });
  const { code, stderr } = await run.finally(() => clearTimeout(timer));
  if (ctrl.signal.aborted) throw new Error(`Antigravity CLI didn't report usage within ${PROBE_TIMEOUT_MS / 1000}s.`);
  if (code === 0) return agyLimits(parseJson(lines.join("\n")));
  if (/sign in/i.test(stderr)) return { status: "unavailable", windows: [] };
  if (/unexpected argument|unknown (sub)?command/i.test(stderr)) throw new Error(`Update agy: this version can't report usage limits. Run "agy update" in a terminal.`);
  const last = stderr.trim().split("\n").pop()?.replace(/^\s*error:\s*/i, "").replace(/\S+@\S+/g, "your account").trim();
  throw new Error(last ? `Antigravity CLI stopped: ${last}` : "Antigravity CLI stopped before it reported usage.");
}

const probes = { claude: probeClaude, codex: probeCodex, agy: probeAgy };

const cache = new Map<string, { at: number; limits: ProviderLimits }>();
const lastGood = new Map<string, ProviderLimits>();
const checking = new Map<string, Promise<ProviderLimits>>();

const configKey = (id: LimitsProviderId) => `${id}:${JSON.stringify(launchFor(id))}`;

async function check(id: LimitsProviderId, key: string): Promise<ProviderLimits> {
  const checkedAt = Date.now();
  const launch = launchFor(id);
  const bin = which(launch.bin);
  try {
    const probe: Probe = bin ? await probes[id](bin, launch) : { status: "not-installed", windows: [] };
    const limits = { provider: id, checkedAt, ...probe };
    if (limits.status === "ok") lastGood.set(key, limits);
    else lastGood.delete(key);
    return limits;
  } catch (e) {
    const error = (e as Error).message;
    const good = lastGood.get(key);
    return good ? { ...good, error } : { provider: id, status: "error", checkedAt, windows: [], error };
  }
}

const scopedModel = (w: UsageWindow) => (w.id.startsWith("seven_day_") ? w.id.slice("seven_day_".length).toLowerCase() : "");
const appliesTo = (w: UsageWindow, model: string) => !scopedModel(w) || (!!model && model.toLowerCase().includes(scopedModel(w)));

export function blockedUntil(limits: ProviderLimits, model: string, now = Date.now()): number | null {
  if (limits.status !== "ok" || limits.error) return null;
  if (limits.windows.some((w) => w.id === "extra_usage" && w.usedPercent < 100) || limits.credits === "Unlimited" || Number(limits.credits) > 0) return null;
  const resets = limits.windows.filter((w) => w.usedPercent >= 100 && w.resetsAt && w.resetsAt > now && appliesTo(w, model)).map((w) => w.resetsAt!);
  return resets.length ? Math.max(...resets) : null;
}

export const WAKE_GAP_MS = 30_000;

export function wakeSlot(resetsAt: number, taken: number[], now = Date.now()) {
  let slot = Math.max(resetsAt, now) + WAKE_GAP_MS;
  for (const t of [...taken].sort((a, b) => a - b)) if (Math.abs(t - slot) < WAKE_GAP_MS) slot = t + WAKE_GAP_MS;
  return slot;
}

export async function limitResetsAt(provider: string, model: string): Promise<number | null> {
  return provider === "claude" || provider === "codex" ? blockedUntil(await providerLimits(provider, true), model) : null;
}

export function providerLimits(id: LimitsProviderId, refresh = false): Promise<ProviderLimits> {
  const key = configKey(id);
  const cached = cache.get(key);
  if (cached && !refresh && Date.now() - cached.at < CACHE_MS) return Promise.resolve(cached.limits);
  let running = checking.get(key);
  if (!running) {
    running = check(id, key)
      .then((limits) => (cache.set(key, { at: Date.now(), limits }), limits))
      .finally(() => checking.delete(key));
    checking.set(key, running);
  }
  return running;
}
