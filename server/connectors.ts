import { mkdirSync } from "node:fs";
import { nameTaken } from "../shared/connectors";
import type { Bot, Connector, ConnectorAccess, ConnectorCheck, ConnectorStatus } from "../shared/types";
import { publish } from "./bus";
import { LOCAL_BASE } from "./config";
import * as db from "./db";
import { access, bearer, detect, finishSignIn, forget, hasStaticAuth, isAccepted, needsDetect, needsToken, onAuthChange, renew } from "./oauth";
import { launchFor, providers } from "./providers";
import { ServerStopping } from "./providers/spawn";
import { nameKey, type CheckResult, type RunConnector } from "./providers/types";

const CHECK_MS = 45_000;
const NO_TOKEN = new Set<ConnectorAccess["auth"]>(["needed", "expired", "failed"]);
const DRAFT_MS = 60 * 60_000;

const drafts = new Map<string, Connector>();

export const findConnector = (id: string) => db.listConnectors().find((c) => c.id === id) ?? drafts.get(id) ?? null;

export function holdDraft(c: Omit<Connector, "createdAt">): Connector {
  const draft = { ...c, createdAt: Date.now() };
  drafts.set(c.id, draft);
  setTimeout(() => void dropDraft(c.id), DRAFT_MS).unref();
  return draft;
}

export function keepDraft(c: Connector): string {
  if (!drafts.has(c.id)) return "";
  const { auth, problem } = access(c);
  if (NO_TOKEN.has(auth)) return `Sign in to ${c.name} first.`;
  if (auth !== "signed-in" && !isAccepted(c)) return problem || `${c.name} didn't answer the way it should, so it wasn't added. Try again.`;
  if (nameTaken(c.name, db.listConnectors())) return `Another account is already called ${c.name}. Choose another label.`;
  drafts.delete(c.id);
  db.saveConnector(c);
  return "";
}

export function renameDraft(id: string, name: string) {
  const draft = drafts.get(id);
  if (draft) drafts.set(id, { ...draft, name });
  return !!draft;
}

export async function dropDraft(id: string) {
  const draft = drafts.get(id);
  if (!draft) return;
  drafts.delete(id);
  await forget(draft);
}

const namesOnly = (values: Record<string, string>) =>
  Object.fromEntries(Object.entries(values).filter(([, v]) => v !== "").map(([k]) => [k, ""]));
export const withoutValues = (c: Connector): Connector => ({ ...c, env: namesOnly(c.env), headers: namesOnly(c.headers) });

export function keepSaved(next: Record<string, string>, saved: Record<string, string> = {}, caseless = false) {
  const find = (k: string) => (caseless ? Object.entries(saved).find(([s]) => s.toLowerCase() === k.toLowerCase())?.[1] : saved[k]);
  return Object.fromEntries(
    Object.entries(next)
      .map(([k, v]) => [k, v === "" ? (find(k) ?? "") : String(v)] as const)
      .filter(([, v]) => v !== ""),
  );
}

const MIN_SECRET = 8;
const AUTH_KEY = /(?:auth|token|secret|key|pass|cookie|credential)/i;
const AUTH_SCHEME = /^(?:bearer|basic|token|apikey)\s+(.+)$/i;

const secretParts = ([key, raw]: [string, string]) => {
  const value = raw.trim();
  if (!value) return [];
  const out: string[] = [];
  const scheme = AUTH_SCHEME.exec(value);
  if (scheme?.[1]) out.push(value, scheme[1].trim());
  else if (AUTH_KEY.test(key)) out.push(value);
  for (const part of [value, ...value.split(/\s+/)]) {
    if (part.length >= MIN_SECRET) out.push(part);
  }
  return out;
};

const savedSecrets = (connectors: Connector[]) =>
  connectors.flatMap((c) => [...Object.entries(c.headers), ...Object.entries(c.env)]).flatMap(secretParts);

export const scrubSecrets = (text: string, connectors: Connector[], extra: string[] = []) =>
  [...new Set([...extra.filter(Boolean), ...savedSecrets(connectors)])]
    .sort((a, b) => b.length - a.length)
    .reduce((t, s) => t.split(s).join("…"), text);

const detecting = new Set<string>();
const checking = new Map<string, Connector[]>();
const pair = (botId: string, connectorId: string) => `${botId}:${connectorId}`;
let queue: Promise<unknown> = Promise.resolve();

const usersOf = (connectorId: string) => db.listBots().filter((b) => b.connectorIds.includes(connectorId)).map((b) => b.id);

onAuthChange((connectorId) => {
  const c = findConnector(connectorId);
  const signedIn = !!c && access(c).auth === "signed-in";
  if (signedIn) keepDraft(c);
  db.clearChecks({ connectorId });
  publish({ type: "connectors" });
  if (signedIn) void checkBots(usersOf(connectorId), connectorId);
});

function detectLater(c: Connector) {
  if (detecting.has(c.id)) return;
  detecting.add(c.id);
  void detect(c)
    .catch(() => {})
    .finally(() => {
      detecting.delete(c.id);
      publish({ type: "connectors" });
    });
}

function checkFor(bot: Bot, a: ConnectorAccess, saved: ConnectorCheck | undefined): ConnectorCheck {
  const base: ConnectorCheck = { botId: bot.id, connectorId: a.connectorId, state: "unchecked", tools: [], detail: "", checkedAt: null };
  if (!providers[bot.provider].checkConnectors) return { ...base, state: "unsupported" };
  if (checking.has(pair(bot.id, a.connectorId))) return { ...base, state: "checking" };
  if (NO_TOKEN.has(a.auth)) return { ...base, state: "auth" };
  const expired = a.expiresAt !== null && a.expiresAt < Date.now();
  if (a.auth === "error" || (a.problem && expired)) return { ...base, state: "failed", detail: a.problem };
  return saved ?? base;
}

export function connectorStatus(): ConnectorStatus {
  const connectors = db.listConnectors();
  for (const c of connectors) if (needsDetect(c)) detectLater(c);
  const accesses = connectors.map(access);
  const saved = new Map(db.listChecks().map((r) => [pair(r.botId, r.connectorId), r]));
  const checks = db.listBots().flatMap((bot) =>
    connectors
      .filter((c) => c.kind === "http" && bot.connectorIds.includes(c.id))
      .map((c) => checkFor(bot, accesses.find((a) => a.connectorId === c.id)!, saved.get(pair(bot.id, c.id)))),
  );
  return { connectors: connectors.map(withoutValues), access: [...accesses, ...[...drafts.values()].map(access)], checks, callbackUrl: `${LOCAL_BASE}/oauth/callback` };
}

const withoutAuthorization = (headers: Record<string, string>) =>
  Object.fromEntries(Object.entries(headers).filter(([k]) => k.toLowerCase() !== "authorization"));

function toolKeys(connectors: Connector[]) {
  const keys = new Map<string, string>();
  const taken = new Set<string>();
  for (const c of connectors) {
    const name = nameKey(c.name);
    let key = name;
    for (let n = 2; taken.has(key); n++) key = `${name}_${n}`;
    taken.add(key);
    keys.set(c.id, key);
  }
  return keys;
}

export async function connectorsForRun(bot: Bot) {
  const all = db.listConnectors();
  const keys = toolKeys(all);
  const connectors: RunConnector[] = [];
  const env: Record<string, string> = {};
  const unavailable: string[] = [];
  for (const c of all.filter((x) => bot.connectorIds.includes(x.id)).map((x): RunConnector => ({ ...x, key: keys.get(x.id) }))) {
    if (c.kind !== "http" || hasStaticAuth(c)) {
      connectors.push(c);
      continue;
    }
    if (needsDetect(c)) await detect(c);
    const token = await bearer(c);
    if (token) {
      const tokenEnv = `FABS_MCP_TOKEN_${Object.keys(env).length + 1}`;
      env[tokenEnv] = token;
      connectors.push({ ...c, headers: withoutAuthorization(c.headers), tokenEnv });
    } else if (!needsToken(c)) connectors.push(c);
    else unavailable.push(`${c.name} (${access(c).auth === "error" ? "can't sign in" : "needs sign-in"})`);
  }
  return { connectors, env, unavailable };
}

async function checkBot(bot: Bot, list: Connector[], retry = true): Promise<void> {
  const refused: Connector[] = [];
  try {
    const checked = db.listConnectors();
    const plugins = await connectorsForRun({ ...bot, connectorIds: list.map((c) => c.id) });
    const reachable = plugins.connectors.filter((c) => c.kind === "http");
    if (!reachable.length) return;
    const launch = launchFor(bot.provider);
    const label = providers[bot.provider].label;
    let results: Record<string, CheckResult> = {};
    let failure = "";
    try {
      mkdirSync(bot.cwd, { recursive: true });
      results = await providers[bot.provider].checkConnectors!({
        bot,
        launch: { ...launch, env: { ...launch.env, ...plugins.env } },
        cwd: bot.cwd,
        connectors: reachable,
        signal: AbortSignal.timeout(CHECK_MS),
      });
    } catch (e) {
      if (e instanceof ServerStopping) throw e;
      failure = (e as Error).message;
    }
    const secrets = Object.values(plugins.env);
    for (const c of reachable) {
      if (!Bun.deepEquals(findConnector(c.id), checked.find((x) => x.id === c.id))) continue;
      const r = results[c.id] ?? { state: "failed", tools: [], detail: failure || `${label} didn't report ${c.name} in time.` };
      try {
        db.saveCheck({ botId: bot.id, connectorId: c.id, state: r.state, tools: r.tools, detail: scrubSecrets(r.detail, list, secrets) });
      } catch {}
      if (retry && c.tokenEnv && r.state === "auth") refused.push(c);
    }
  } catch (e) {
    console.error("plugin check failed:", (e as Error).message);
  } finally {
    for (const c of list) if (checking.get(pair(bot.id, c.id)) === list) checking.delete(pair(bot.id, c.id));
    publish({ type: "connectors" });
  }
  const renewed: Connector[] = [];
  for (const c of refused) if (await renew(c)) renewed.push(c);
  if (renewed.length) await checkBot(bot, renewed, false);
}

export function checkBots(botIds: string[], connectorId?: string): Promise<void> {
  const jobs: [Bot, Connector[]][] = [];
  for (const id of botIds) {
    const bot = db.getBot(id);
    if (!bot || !providers[bot.provider].checkConnectors) continue;
    const list = db.listConnectors().filter((c) => c.kind === "http" && bot.connectorIds.includes(c.id) && (!connectorId || c.id === connectorId));
    if (!list.length) continue;
    for (const c of list) checking.set(pair(bot.id, c.id), list);
    jobs.push([bot, list]);
  }
  if (!jobs.length) return Promise.resolve();
  publish({ type: "connectors" });
  const run = queue.then(async () => {
    for (const [bot, list] of jobs) await checkBot(bot, list);
  });
  queue = run.catch(() => {});
  return run;
}

export async function checkConnector(c: Connector, botId?: string) {
  await detect(c);
  publish({ type: "connectors" });
  await checkBots(botId ? [botId] : usersOf(c.id), c.id);
}

export async function connectorSaved(c: Connector) {
  db.clearChecks({ connectorId: c.id });
  publish({ type: "connectors" });
  await checkConnector(c);
}

export function botSaved(before: Bot, after: Bot) {
  const sameIds = before.connectorIds.length === after.connectorIds.length && before.connectorIds.every((id) => after.connectorIds.includes(id));
  if (before.provider === after.provider && sameIds) return;
  db.clearChecks({ botId: after.id });
  publish({ type: "connectors" });
  void checkBots([after.id]);
}

export const finishConnectorSignIn = (query: URLSearchParams) => finishSignIn(query, findConnector);
