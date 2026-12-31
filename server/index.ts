import "./data-lock";
import { stopLeftovers } from "./leftovers";
import { isUtf8 } from "node:buffer";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { hostname } from "node:os";
import { basename, join, relative } from "node:path";
import type { Server, ServerWebSocket } from "bun";
import { ENV_NAME, type Bot, type HostInfo, type MessagePart, type PairingLink, type ProviderSettings, type ScreenSurface, type ServerEvent, type WebhookSettings } from "../shared/types";
import { duplicateName, sameDestination } from "../shared/connectors";
import { BOT_TEMPLATES, CONNECTOR_PRESETS } from "../shared/templates";
import { DATA_DIR, FILES_DIR, LOCAL_CALLBACK, PORT, SERVE_TARGET_PORT, SHARED_DIR, TAILSCALE_SERVE_PORT, VERSION, WEB_DIST, WORK_ROOT, callbackAt } from "./config";
import * as db from "./db";
import { authorized, deviceId, isLoopback, listDevices, localOwner, ownerOnly, newPairingCode, pairCookie, pairDevice, redeemPairingCode, removeDevice, sameOrigin } from "./auth";
import { botSaved, checkConnector, connectorSaved, connectorStatus, dropDraft, findConnector, finishConnectorSignIn, holdDraft, keepDraft, keepSaved, renameDraft, withoutValues } from "./connectors";
import { getLinks, getStatuses, publish, subscribe } from "./bus";
import { closeAllComputers, computerState, computerViewerMessage, forgetComputer, listComputers, releaseComputer, unwatchComputer, watchComputer } from "./computer";
import { linkPreview } from "./link-previews";
import { handleMcp, decideApproval } from "./mcp";
import { library } from "./library";
import { ensureBotMemory, ensureSharedUserMemory } from "./memory";
import { RedirectRefused, SignInError, access, configureClient, configuredRedirect, forget, forgetOrphans, shareGoogleClient, signOut, startSignIn } from "./oauth";
import { realPathWithin, within } from "./paths";
import { answerCard, AUTO_CONTINUE, autoContinue, bringInBot, type CardAnswer, closeSet, directThread, editMessageParts, greet, isPendingSecret, isRetired, noteRename, postUserMessage, removeBot, removeFromGroup, replyToCard, resumeSavedTurns, settleStatusesIn, settleWait, stopStartingTurns, stopTurns, turnsEnded } from "./orchestrator";
import { isProviderId, launchFor, providerInfo, providers, providerSettings, signOut as signOutProvider, startSignIn as startProviderSignIn, updateProvider } from "./providers";
import { clearAskHooks } from "./providers/agy";
import { scanClaudeInventory } from "./providers/claude";
import { scanCodexInventory } from "./providers/codex";
import { isLimitsProviderId, providerLimits } from "./providers/limits";
import { killClis, startClisAfter } from "./providers/spawn";
import { fireRoutine, reschedule, stopRoutines, withNextRun } from "./scheduler";
import { deleteSecret, forgetSecrets, listSecrets, saveSecret, SECRET_MAX, SECRET_MIN } from "./secrets";
import { closeAllScreens, findChromium, forgetScreen, listScreens, releaseScreen, screenState, unwatchScreen, viewerMessage, watchScreen, type Viewer } from "./screen";
import { disableServe, enableServe, killRunningCommands, tailscaleState, type ServeProblem } from "./tailscale";
import { isHtmlFilename, VISUAL_MAX_BYTES, visualHeaders, wrapVisualHtml } from "./visuals";
import { isSignatureHeader, isSignaturePrefix, isWebhookUrl } from "./webhook";

startClisAfter(stopLeftovers().catch(console.error));
clearAskHooks(DATA_DIR);
db.closeDanglingMessages();
db.pruneEvents();
forgetOrphans(db.listConnectors().map((c) => c.id));
resumeSavedTurns();
reschedule();

const refreshTailscale = () => tailscaleState(SERVE_TARGET_PORT);

let serveProblem: ServeProblem | null = null;
let serveListener: Server<WsData> | null = null;
let serveQueue: Promise<void> = Promise.resolve();
const serveEnabled = () => db.getSetting("tailscale.serve") === "1";

function listenForServe(): boolean {
  try {
    serveListener ??= Bun.serve<WsData>({
      hostname: "127.0.0.1",
      port: SERVE_TARGET_PORT,
      fetch: (req, server) => fetchHandler(req, server, true),
      websocket,
      idleTimeout: 255,
    });
    return true;
  } catch (e) {
    console.warn(`  could not bind 127.0.0.1:${SERVE_TARGET_PORT} for Tailscale HTTPS`, (e as Error).message);
    return false;
  }
}

/** Bring `tailscale serve` in line with the saved setting. One change at a time. */
function applyServe(): Promise<void> {
  serveQueue = serveQueue.then(async () => {
    if (!serveEnabled()) serveProblem = await disableServe(SERVE_TARGET_PORT, TAILSCALE_SERVE_PORT);
    else if (!stopping) serveProblem = listenForServe() ? await enableServe(SERVE_TARGET_PORT, TAILSCALE_SERVE_PORT) : "target-busy";
    await refreshTailscale();
  });
  return serveQueue;
}

const listeners: Server<WsData>[] = [];
let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  for (const listener of [...listeners, serveListener]) void listener?.stop(true);
  stopRoutines();
  stopStartingTurns();
  const off = serveQueue.then(() => (serveEnabled() ? disableServe(SERVE_TARGET_PORT, TAILSCALE_SERVE_PORT) : null));
  Promise.race([Promise.all([off, killClis("SIGTERM").then(turnsEnded), closeAllScreens(), closeAllComputers()]), Bun.sleep(5_000)]).finally(() => {
    killRunningCommands();
    void killClis("SIGKILL");
    process.exit(0);
  });
}

const json = (data: unknown, status = 200) => Response.json(data, { status });
const API: db.EventOrigin = { actor: "api" };
const bad = (message: string, status = 400) => json({ error: message }, status);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const positiveWhole = (text: string) => (/^[1-9]\d*$/.test(text) && Number.isSafeInteger(Number(text)) ? Number(text) : null);
const MESSAGE_PAGE_MAX = 200;
const PAIR_BODY_MAX = 1024;
const BOT_DELETED = "It was deleted on your PC.";
const PAIRING_REFUSED = "This pairing link expired or was already used. On your PC, open This PC and choose Pair a device to get a new one.";

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function body<T = any>(req: Request): Promise<T> {
  if (!req.headers.get("content-type")?.startsWith("application/json")) throw new HttpError(415, "expected application/json");
  try {
    return (await req.json()) as T;
  } catch {
    return {} as T;
  }
}

async function visualResponse(req: Request, f: db.FileRow, url: URL): Promise<Response> {
  if (req.method !== "GET" && req.method !== "HEAD") return new Response("method not allowed", { status: 405 });
  if (!isHtmlFilename(f.name)) return new Response("unsupported file type", { status: 415 });
  let size: number;
  try {
    const s = statSync(f.path);
    if (!s.isFile()) return new Response("not found", { status: 404 });
    size = s.size;
  } catch {
    return new Response("not found", { status: 404 });
  }
  if (size > VISUAL_MAX_BYTES) return new Response("visual too large", { status: 413 });
  const bytes = readFileSync(f.path);
  if (!isUtf8(bytes)) return new Response("unsupported encoding", { status: 415 });
  const headers = visualHeaders();
  if (req.method === "HEAD") return new Response(null, { status: 200, headers });
  const dark = url.searchParams.get("theme") === "dark";
  return new Response(await wrapVisualHtml(bytes.toString("utf8"), dark), { status: 200, headers });
}

function fileHeaders(name: string, download: boolean): Record<string, string> {
  const type = Bun.file(name.toLowerCase()).type;
  const headers: Record<string, string> = {
    "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${encodeURIComponent(name)}"`,
    "X-Content-Type-Options": "nosniff",
  };
  if (download) headers["Content-Security-Policy"] = "default-src 'none'; sandbox";
  else if (type.startsWith("image/svg")) headers["Content-Security-Policy"] = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
  else if (/html|xml/.test(type)) headers["Content-Security-Policy"] = "sandbox allow-scripts allow-forms allow-popups allow-downloads";
  return headers;
}

function sanitizeBot(input: Partial<Bot>, existing?: Bot): Omit<Bot, "createdAt"> {
  const name = String(input.name ?? existing?.name ?? "").trim() || "New Bot";
  return {
    id: existing?.id ?? input.id ?? db.newId(),
    name,
    label: String(input.label ?? existing?.label ?? "").trim(),
    role: String(input.role ?? existing?.role ?? ""),
    instructions: String(input.instructions ?? existing?.instructions ?? ""),
    shape: (input.shape ?? existing?.shape ?? "blob") as Bot["shape"],
    color: String(input.color ?? existing?.color ?? "#111111"),
    provider: (input.provider ?? existing?.provider ?? "claude") as Bot["provider"],
    model: String(input.model ?? existing?.model ?? ""),
    cwd: String(input.cwd || existing?.cwd || join(WORK_ROOT, db.slug(name) || "bot")),
    autonomy: input.autonomy === "ask" || input.autonomy === "full" ? input.autonomy : (existing?.autonomy ?? "full"),
    connectorIds: Array.isArray(input.connectorIds) ? input.connectorIds.map(String) : (existing?.connectorIds ?? []),
    isTeamLead: typeof input.isTeamLead === "boolean" ? input.isTeamLead : (existing?.isTeamLead ?? false),
  };
}

function saveAndPublish(next: Omit<Bot, "createdAt"> & { createdAt?: number }): Bot {
  try {
    ensureBotMemory(next);
  } catch (e) {
    throw new HttpError(400, `Could not prepare desk folder: ${(e as Error).message}`);
  }
  const formerLead = db.teamLead();
  const bot = db.saveBot(next);
  publish({ type: "bot", bot });
  const cleared = formerLead && formerLead.id !== bot.id && bot.isTeamLead ? db.getBot(formerLead.id) : null;
  if (cleared) publish({ type: "bot", bot: cleared });
  return bot;
}

function createBot(input: Partial<Bot>): Bot {
  const draft = sanitizeBot(input);
  const bot = saveAndPublish({ ...draft, model: draft.model || providerSettings(draft.provider).defaultModel });
  greet(bot);
  return bot;
}

/** A fresh install starts with one bot already waiting in its chat. */
function onboard() {
  if (db.getSetting("onboarded")) return;
  if (db.listBots().length === 0) createBot(BOT_TEMPLATES.find((t) => t.key === "chief")!);
  db.setSetting("onboarded", "1");
}

async function hostInfo(): Promise<HostInfo> {
  const ts = await refreshTailscale();
  return {
    hostname: hostname(),
    version: VERSION,
    port: PORT,
    tailscale: ts,
    serve: { enabled: serveEnabled(), port: TAILSCALE_SERVE_PORT, problem: serveProblem },
    workRoot: WORK_ROOT,
  };
}

async function pairingLink(): Promise<PairingLink | null> {
  const ts = await refreshTailscale();
  const httpsUrl = serveEnabled() && !serveProblem ? ts.serveUrl : null;
  const base = httpsUrl ?? (ts.dnsName ? `http://${ts.dnsName}:${PORT}` : ts.ip ? `http://${ts.ip}:${PORT}` : null);
  if (!base) return null;
  const { code, expiresAt } = newPairingCode();
  return { url: `${base}/pair?code=${code}`, expiresAt };
}

type From = { ip: string | undefined; viaServe: boolean };
type Handler = (req: Request, params: Record<string, string>, url: URL, from: From) => Response | Promise<Response>;
const routes: [string, RegExp, string[], Handler][] = [];
function route(method: string, path: string, h: Handler) {
  const keys: string[] = [];
  const re = new RegExp("^" + path.replace(/:(\w+)/g, (_, k) => (keys.push(k), "([^/]+)")) + "$");
  routes.push([method, re, keys, h]);
}

route("GET", "/api/host", () => hostInfo().then(json));
route("PUT", "/api/host/serve", async (req) => {
  const { enabled } = await body<{ enabled: boolean }>(req);
  db.setSetting("tailscale.serve", enabled ? "1" : "0");
  await applyServe();
  if (serveProblem) db.setSetting("tailscale.serve", enabled ? "0" : "1");
  return json(await hostInfo());
});
route("POST", "/api/pairing-links", async () => {
  const link = await pairingLink();
  return link ? json(link) : bad("Start Tailscale on this PC to pair a device.", 409);
});
route("GET", "/api/devices", (req) => json(listDevices(req)));
route("DELETE", "/api/devices/:id", (_r, p) => {
  if (!removeDevice(p.id!)) return bad("not found", 404);
  for (const ws of sockets) if (ws.data.deviceId === p.id) ws.close(1008, "device removed");
  publish({ type: "devices" });
  return json({ ok: true });
});
route("GET", "/api/providers", (_r, _p, url) => providerInfo(url.searchParams.has("refresh")).then(json));
route("GET", "/api/providers/:id/limits", (_r, p, url) => {
  const id = p.id!;
  if (!isLimitsProviderId(id)) return bad("not found", 404);
  return providerLimits(id, url.searchParams.has("refresh")).then(json);
});
route("GET", "/api/auto-continue", () => json({ enabled: autoContinue() }));
route("PUT", "/api/auto-continue", async (req) => {
  const { enabled } = await body<{ enabled: boolean }>(req);
  db.setSetting(AUTO_CONTINUE, enabled === true ? "1" : "0");
  return json({ enabled: autoContinue() });
});
const LINK_PREVIEWS = "links.previews";
const linkPreviews = () => ({ type: "link-previews", enabled: db.getSetting(LINK_PREVIEWS) === "1" }) as const;
route("PUT", "/api/link-previews", async (req) => {
  const { enabled } = await body<{ enabled: boolean }>(req);
  db.setSetting(LINK_PREVIEWS, enabled === true ? "1" : "0");
  publish(linkPreviews());
  return json({ ok: true });
});
route("GET", "/api/messages/:id/link-preview", (_r, p, url) => {
  if (!linkPreviews().enabled) return bad("Link previews are off.", 403);
  return linkPreview(db.getMessage(p.id!), url.searchParams.get("url") ?? "", url.searchParams.has("picture"));
});
route("PUT", "/api/providers/:id", async (req, p) => {
  const id = p.id!;
  if (!isProviderId(id)) return bad("not found", 404);
  const patch = await body<Partial<ProviderSettings>>(req);
  const badName = Object.keys(patch.env ?? {}).find((name) => !ENV_NAME.test(name));
  if (badName) return bad(`"${badName}" isn't a valid variable name. Use letters, digits and _, and don't start with a digit.`);
  return json(await updateProvider(id, patch));
});
route("POST", "/api/providers/:id/sign-in", async (_r, p) => {
  const id = p.id!;
  const account = isProviderId(id) ? providers[id].signIn : undefined;
  return isProviderId(id) && account ? json(await startProviderSignIn(id, account)) : bad("not found", 404);
});
route("DELETE", "/api/providers/:id/sign-in", async (_r, p) => {
  const id = p.id!;
  const account = isProviderId(id) ? providers[id].signIn : undefined;
  return isProviderId(id) && account ? json(await signOutProvider(id, account)) : bad("not found", 404);
});

route("GET", "/api/bots", () => json(db.listBots()));
route("POST", "/api/bots", async (req) => {
  const b = await body<Partial<Bot>>(req);
  if (b.id !== undefined && !(typeof b.id === "string" && UUID.test(b.id))) return bad("id must be a UUID");
  const made = b.id ? db.getBot(b.id) : null;
  if (b.id && !made && db.wasDeleted(b.id)) return bad(BOT_DELETED, 410);
  return json(made ?? createBot(b));
});
route("PUT", "/api/bots/:id", async (req, p) => {
  const input = await body<Partial<Bot>>(req);
  const existing = db.getBot(p.id!);
  if (!existing) return bad("not found", 404);
  const next = sanitizeBot(input, existing);
  if (next.provider !== existing.provider || next.cwd !== existing.cwd) db.resetSessionsForBot(existing.id);
  const bot = saveAndPublish({ ...next, createdAt: existing.createdAt });
  botSaved(existing, bot);
  if (bot.name !== existing.name) noteRename(bot);
  return json(bot);
});
route("DELETE", "/api/bots/:id", async (_r, p) => {
  removeBot(p.id!);
  await forgetScreen(p.id!);
  await forgetComputer(p.id!);
  for (const thread of db.listThreads()) {
    for (const msg of db.listMessages(thread.id)) {
      if (msg.parts.some((part) => part.type === "secret" && part.botId === p.id! && isPendingSecret(part))) {
        editMessageParts(msg.id, (parts) => {
          for (const part of parts) if (part.type === "secret" && part.botId === p.id! && isPendingSecret(part)) part.status = "cancelled";
        });
      }
    }
  }
  forgetSecrets(p.id!);
  publish({ type: "bot.deleted", botId: p.id! });
  reschedule();
  return json({ ok: true });
});
route("POST", "/api/bots/:id/reset", (_r, p) => {
  db.resetSessionsForBot(p.id!);
  return json({ ok: true });
});
route("GET", "/api/bots/:id/secrets", (_r, p) => {
  if (!db.getBot(p.id!)) return bad("not found", 404);
  return json(listSecrets(p.id!));
});
route("DELETE", "/api/bots/:id/secrets/:envKey", (_r, p) => {
  if (!deleteSecret(p.id!, p.envKey!)) return bad("not found", 404);
  return json(listSecrets(p.id!));
});
route("POST", "/api/bots/:id/direct", (_r, p) => (db.getBot(p.id!) ? json(directThread(p.id!, API)) : bad(BOT_DELETED, 410)));
route("GET", "/api/bots/:id/files", (_r, p, url) => {
  const bot = db.getBot(p.id!);
  if (!bot) return bad("not found", 404);
  mkdirSync(bot.cwd, { recursive: true });
  const dir = within(bot.cwd, url.searchParams.get("path") ?? "");
  if (!dir || !existsSync(dir)) return bad("no such folder", 404);
  const entries = readdirSync(dir, { withFileTypes: true })
    .filter((e) => !e.name.startsWith(".") || e.name === ".claude")
    .filter((e) => within(bot.cwd, join(dir, e.name)))
    .map((e) => {
      const full = join(dir, e.name);
      let size = 0;
      let mtime = 0;
      try {
        const s = statSync(full);
        size = s.size;
        mtime = s.mtimeMs;
      } catch {}
      return { name: e.name, dir: e.isDirectory(), size, mtime, path: relative(bot.cwd, full) };
    })
    .sort((a, b) => Number(b.dir) - Number(a.dir) || b.mtime - a.mtime);
  return json({ root: bot.cwd, path: relative(bot.cwd, dir), entries });
});
route("GET", "/api/bots/:id/file", (_r, p, url) => {
  const bot = db.getBot(p.id!);
  const path = url.searchParams.get("path") ?? "";
  const real = bot && realPathWithin(bot.cwd, path);
  if (!real || !existsSync(real) || !statSync(real).isFile()) return bad("not found", 404);
  return new Response(Bun.file(real, { type: Bun.file(basename(path).toLowerCase()).type }), {
    headers: fileHeaders(basename(path), url.searchParams.has("download")),
  });
});

function pin(id: string, pinned: boolean) {
  const ids = db.setPinned(id, pinned);
  publish({ type: "pins", ids });
  return json(ids);
}
route("PUT", "/api/pins/:id", (_r, p) => (db.canPin(p.id!) ? pin(p.id!, true) : bad("not found", 404)));
route("DELETE", "/api/pins/:id", (_r, p) => pin(p.id!, false));

route("GET", "/api/threads", () => json(db.listThreads()));
route("POST", "/api/threads", async (req) => {
  const b = await body<{ botIds: string[]; text?: string; title?: string; fileIds?: string[] }>(req);
  const ids = (b.botIds ?? []).filter((id) => db.getBot(id));
  if (!ids.length) return bad("pick at least one bot");
  const thread = db.createThread(ids.length > 1 ? "group" : "direct", ids, b.title ?? "", API);
  publish({ type: "thread", thread });
  const parts = messageParts(b.text, b.fileIds);
  if (parts.length) await postUserMessage(thread.id, parts);
  return json(db.getThread(thread.id));
});
route("PATCH", "/api/threads/:id", async (req, p) => {
  const b = await body(req);
  const t = db.updateThread(p.id!, {
    ...(b.title !== undefined && { title: String(b.title) }),
    ...(b.topic !== undefined && { topic: String(b.topic) }),
  });
  if (!t) return bad("not found", 404);
  publish({ type: "thread", thread: t });
  return json(t);
});
route("DELETE", "/api/threads/:id", (_r, p) => {
  stopTurns(p.id!);
  db.deleteThread(p.id!, API);
  settleStatusesIn(p.id!);
  publish({ type: "thread.deleted", threadId: p.id! });
  return json({ ok: true });
});
route("GET", "/api/threads/:id/events", (_r, p, url) => {
  const after = Number(url.searchParams.get("after") ?? 0);
  const limit = Number(url.searchParams.get("limit") ?? 200);
  if (!Number.isInteger(after) || !Number.isInteger(limit)) return bad("after and limit must be whole numbers");
  return json(db.listEvents(p.id!, after, limit));
});
route("GET", "/api/threads/:id/messages", (_r, p, url) => {
  const limit = url.searchParams.get("limit");
  const before = url.searchParams.get("before");
  if (limit === null && before === null) return json(db.listMessages(p.id!));
  const pageSize = limit === null ? MESSAGE_PAGE_MAX : positiveWhole(limit);
  const beforeSeq = before === null ? Number.MAX_SAFE_INTEGER : positiveWhole(before);
  if (pageSize === null || pageSize > MESSAGE_PAGE_MAX) return bad(`limit must be a whole number from 1 to ${MESSAGE_PAGE_MAX}`);
  if (beforeSeq === null) return bad("before must be a positive whole number");
  return json(db.listMessagesBefore(p.id!, beforeSeq, pageSize));
});
route("GET", "/api/usage", (_r, _p, url) => {
  const limit = Number(url.searchParams.get("limit") ?? 100);
  if (!Number.isInteger(limit)) return bad("limit must be a whole number");
  const turns = db.listTurnUsage({
    threadId: url.searchParams.get("threadId") ?? undefined,
    botId: url.searchParams.get("botId") ?? undefined,
    limit: Math.min(Math.max(limit, 1), 500),
  });
  return json({ turns, summary: db.usageSummary(turns) });
});
route("POST", "/api/threads/:id/messages", async (req, p) => {
  const b = await body<{ id?: string; text?: string; fileIds?: string[] }>(req);
  if (b.id !== undefined && !(typeof b.id === "string" && UUID.test(b.id))) return bad("id must be a UUID");
  const parts = messageParts(b.text, b.fileIds);
  if (!parts.length) return bad("empty message");
  const m = await postUserMessage(p.id!, parts, undefined, b.id);
  return m ? json(m) : bad("that id belongs to another chat", 409);
});
route("POST", "/api/threads/:id/read", (_r, p) => {
  const t = db.updateThread(p.id!, { unread: 0 });
  if (t) publish({ type: "thread", thread: t });
  return json({ ok: true });
});
route("POST", "/api/threads/:id/unread", (_r, p) => {
  const t = db.getThread(p.id!);
  if (!t) return bad("not found", 404);
  publish({ type: "thread", thread: db.updateThread(t.id, { unread: t.unread || 1, markedUnread: true })! });
  return json({ ok: true });
});
route("POST", "/api/threads/:id/stop", (_r, p) => {
  stopTurns(p.id!);
  return json({ ok: true });
});
route("POST", "/api/threads/:id/members", async (req, p) => {
  const { botId } = await body(req);
  const thread = bringInBot(p.id!, String(botId), API);
  return thread ? json(thread) : bad("not found", 404);
});
route("DELETE", "/api/threads/:id/members/:botId", (_r, p) => {
  const thread = db.getThread(p.id!);
  if (thread?.kind !== "group") return bad("not found", 404);
  if (!thread.memberIds.includes(p.botId!)) return json(thread);
  if (thread.memberIds.length === 1) return bad("A group needs at least one bot.", 409);
  return json(removeFromGroup(thread.id, p.botId!));
});
route("GET", "/api/threads/:id/library", async (_r, p) => json(await library(p.id!)));

function webhookSettings(threadId: string): WebhookSettings {
  const w = db.getWebhook(threadId);
  return { configured: !!w, signing: { enabled: !!w?.secret, header: w?.header ?? "", encoding: w?.encoding ?? "hex", prefix: w?.prefix ?? "" } };
}

function webhookChanged(threadId: string) {
  publish({ type: "thread", thread: db.getThread(threadId)! });
  return json(webhookSettings(threadId));
}

function groupThread(id: string) {
  const t = db.getThread(id);
  if (t?.kind !== "group") throw new HttpError(404, "Webhooks belong to group chats.");
  return t;
}

route("GET", "/api/threads/:id/webhook", (_r, p) => json(webhookSettings(groupThread(p.id!).id)));
route("PUT", "/api/threads/:id/webhook", async (req, p) => {
  const thread = groupThread(p.id!);
  const b = await body<{ url?: string; signing?: boolean; secret?: string; header?: string; encoding?: string; prefix?: string }>(req);
  const saved = db.getWebhook(thread.id);
  const url = String(b.url ?? "").trim() || saved?.url || "";
  if (!url) return bad("Paste the webhook address.");
  if (!isWebhookUrl(url)) return bad("That isn't a web address. It should start with https:// or http://.");
  const signing = b.signing === true;
  const secret = signing ? String(b.secret ?? "") || saved?.secret || "" : "";
  const header = signing ? String(b.header ?? "").trim() : "";
  const prefix = signing ? String(b.prefix ?? "").trim() : "";
  if (signing && !secret) return bad("Paste the signing secret, or turn signing off.");
  if (signing && !isSignatureHeader(header)) return bad("Give the signature header a name like X-Signature, using letters, digits and dashes.");
  if (!isSignaturePrefix(prefix)) return bad("The prefix can be up to 32 characters, with no spaces.");
  db.saveWebhook({ threadId: thread.id, url, secret, header, encoding: b.encoding === "base64" ? "base64" : "hex", prefix });
  return webhookChanged(thread.id);
});
route("DELETE", "/api/threads/:id/webhook", (_r, p) => {
  const thread = groupThread(p.id!);
  db.deleteWebhook(thread.id);
  return webhookChanged(thread.id);
});

route("POST", "/api/messages/:id/answer", async (req, p) => {
  const { answers, ...one } = await body<CardAnswer & { answers?: CardAnswer[] }>(req);
  const problem = await answerCard(p.id!, Array.isArray(answers) && answers.length ? answers : [one]);
  return problem ? bad(problem) : json({ ok: true });
});
route("POST", "/api/messages/:id/close", async (req, p) => {
  const { partIndex } = await body<{ partIndex: number }>(req);
  const problem = await closeSet(p.id!, partIndex);
  return problem ? bad(problem) : json({ ok: true });
});
route("POST", "/api/messages/:id/screen", async (req, p) => {
  const { partIndex, outcome, released } = await body<{ partIndex: number; outcome: string; released?: boolean }>(req);
  const m = db.getMessage(p.id!);
  const part = m?.parts[partIndex];
  if (!m || part?.type !== "screen" || part.outcome) return bad("that request is already settled", 409);
  const where = part.surface === "computer" ? "computer" : "screen";
  const { controller } = where === "computer" ? computerState(part.botId) : screenState(part.botId);
  if (released && controller === "user") return bad(`someone has taken control of that ${where} again`, 409);
  const done = outcome !== "skipped";
  editMessageParts(m.id, (parts) => {
    const live = parts[partIndex];
    if (live?.type === "screen") live.outcome = done ? "done" : "skipped";
  });
  if (where === "computer") releaseComputer(part.botId);
  else releaseScreen(part.botId);
  const text = done ? `I'm done on your ${where}. It's yours again, carry on.` : `Skip that step on your ${where} and carry on without it.`;
  await replyToCard(m, text);
  return json({ ok: true });
});
route("POST", "/api/messages/:id/connector", async (req, p) => {
  const { partIndex, connectorId, another } = await body<{ partIndex: number; connectorId: string; another?: boolean }>(req);
  const m = db.getMessage(p.id!);
  const part = m?.parts[partIndex];
  if (!m || part?.type !== "connector") return bad("not found", 404);
  if (isRetired(m, part)) return bad("that bot is no longer in this chat", 409);
  const c = findConnector(String(connectorId));
  const bot = db.getBot(part.botId);
  if (!c || !bot) return bad("not found", 404);
  const current = access(c);
  if (["needed", "expired", "failed"].includes(current.auth)) return bad(`Sign in to ${c.name} first.`);
  const alreadyConnected =
    bot.connectorIds.includes(c.id) &&
    (another || (!!part.connected && part.connectorId === c.id && (part.signedInAt ?? null) === (current.signedInAt ?? null)));
  if (alreadyConnected) return bad("that app is already connected", 409);
  const refused = keepDraft(c);
  if (refused) return bad(refused, 409);
  if (!bot.connectorIds.includes(c.id)) botSaved(bot, saveAndPublish({ ...bot, connectorIds: [...bot.connectorIds, c.id] }));
  editMessageParts(m.id, (parts) => {
    const live = parts[partIndex];
    if (live?.type === "connector" && !another) Object.assign(live, { connected: true, connectorId: c.id, name: c.name, signedInAt: current.signedInAt });
  });
  await replyToCard(m, `I connected ${c.name} for you. Its tools are yours now, so carry on.`);
  return json({ ok: true });
});
route("POST", "/api/messages/:id/secret", async (req, p) => {
  const b = await body<{ partIndex: number; value?: unknown; cancel?: boolean }>(req);
  const m = db.getMessage(p.id!);
  const part = m?.parts[b.partIndex];
  if (!m || part?.type !== "secret" || !isPendingSecret(part)) return bad("that request is already settled", 409);
  const cancel = b.cancel === true;
  const thread = db.getThread(m.threadId);
  if (!cancel && (!db.getBot(part.botId) || !thread?.memberIds.includes(part.botId))) {
    editMessageParts(m.id, (parts) => {
      const live = parts[b.partIndex];
      if (live?.type === "secret" && isPendingSecret(live)) live.status = "cancelled";
    });
    return bad("that bot is no longer in this chat", 409);
  }
  const value = typeof b.value === "string" ? b.value.trim() : "";
  if (!cancel && !value) return bad("Paste the value first.");
  if (!cancel && value.length < SECRET_MIN) return bad(`Use at least ${SECRET_MIN} characters.`);
  if (value.length > SECRET_MAX) return bad("That's too long for a key.");
  if (!cancel) saveSecret(part.botId, part.envKey, part.name, value);
  editMessageParts(m.id, (parts) => {
    const live = parts[b.partIndex];
    if (live?.type === "secret") live.status = cancel ? "cancelled" : "saved";
  });
  const text = cancel ? `I'm not adding ${part.name} right now. Carry on without it.` : `I saved ${part.name} securely. It's set in your environment as $${part.envKey}.`;
  await replyToCard(m, text);
  return json({ ok: true });
});
route("POST", "/api/messages/:id/limit", async (req, p) => {
  const { action } = await body<{ action: "continue" | "cancel" }>(req);
  await settleWait(p.id!, action === "continue");
  return json({ ok: true });
});
route("POST", "/api/approvals/:id", async (req, p) => {
  const { decision } = await body(req);
  return decideApproval(p.id!, decision === "allow" ? "allow" : "deny") ? json({ ok: true }) : bad("already decided", 409);
});

route("POST", "/api/upload", async (req) => {
  const form = await req.formData();
  const out = [];
  for (const value of form.getAll("file")) {
    if (!(value instanceof File)) continue;
    const name = basename(value.name).replace(/^\.+$/, "") || "upload";
    const dest = join(SHARED_DIR, "uploads", db.newId(), name);
    await Bun.write(dest, value);
    const f = db.addFile({ thread_id: null, bot_id: null, path: dest, name, size: value.size });
    out.push({ fileId: f.id, name, size: value.size });
  }
  return json(out);
});

const NO_ROUTINE = "This routine was deleted.";
route("GET", "/api/routines", () => json(db.listRoutines().map(withNextRun)));
route("POST", "/api/routines", async (req) => {
  const b = await body(req);
  if (!db.getBot(b.botId)) return bad("unknown bot");
  const r = db.saveRoutine({
    id: b.id ?? db.newId(),
    botId: b.botId,
    name: String(b.name ?? "Routine"),
    cron: String(b.cron ?? ""),
    prompt: String(b.prompt ?? ""),
    threadId: b.threadId ?? null,
    enabled: b.enabled !== false,
  });
  reschedule();
  return json(withNextRun(r));
});
route("PATCH", "/api/routines/:id", async (req, p) => {
  const enabled = (await body(req))?.enabled;
  if (typeof enabled !== "boolean") return bad("enabled must be true or false");
  const r = db.setRoutineEnabled(p.id!, enabled);
  if (!r) return bad(NO_ROUTINE, 404);
  reschedule();
  return json(withNextRun(r));
});
route("DELETE", "/api/routines/:id", (_r, p) => {
  db.deleteRoutine(p.id!);
  reschedule();
  return json({ ok: true });
});
route("POST", "/api/routines/:id/run", (_r, p) => {
  if (!db.getRoutine(p.id!)) return bad(NO_ROUTINE, 404);
  void fireRoutine(p.id!);
  return json({ ok: true });
});

const servedCallback = async () => {
  const { serveUrl } = await refreshTailscale();
  return serveUrl && callbackAt(serveUrl);
};
const callbackFor = async (from: From) => (from.viaServe && (await servedCallback())) || LOCAL_CALLBACK;

route("GET", "/api/connectors", () => json(db.listConnectors().map(withoutValues)));
route("GET", "/api/connectors/presets", () => json(CONNECTOR_PRESETS));
route("GET", "/api/connectors/status", async (_r, _p, _u, from) => json(connectorStatus(await callbackFor(from))));
route("POST", "/api/connectors", async (req, _p, _u, from) => {
  const b = await body(req);
  const draft = b.draft === true;
  const before = typeof b.id === "string" && !draft ? findConnector(b.id) : null;
  const destination = { kind: b.kind === "http" ? "http" : "stdio", command: String(b.command ?? ""), url: String(b.url ?? "") } as const;
  const duplicate = duplicateName(Object.keys(b.headers ?? {}), true);
  if (duplicate) return bad(`${duplicate} is listed twice`);
  if (before && before.url !== destination.url) await forget(before);
  const saved = before && sameDestination(before, destination) ? before : null;
  const next = {
    id: draft ? db.newId() : (b.id ?? db.newId()),
    name: String(b.name ?? "Connector"),
    preset: String(b.preset ?? "custom"),
    ...destination,
    args: Array.isArray(b.args) ? b.args.map(String) : [],
    env: keepSaved(b.env ?? {}, saved?.env),
    headers: keepSaved(b.headers ?? {}, saved?.headers, true),
  };
  const c = draft ? holdDraft(next) : db.saveConnector(next);
  if (typeof b.oauthClientId === "string") configureClient(c, b.oauthClientId, typeof b.oauthClientSecret === "string" ? b.oauthClientSecret : undefined, await callbackFor(from));
  const setUp = typeof b.oauthClientFrom === "string" ? findConnector(b.oauthClientFrom) : null;
  if (setUp) shareGoogleClient(setUp, c);
  if (!draft) void connectorSaved(c);
  return json(withoutValues(c));
});
route("POST", "/api/connectors/:id/draft", (_r, p) => {
  const c = findConnector(p.id!);
  if (!c) return bad("not found", 404);
  const refused = keepDraft(c);
  if (refused) return bad(refused, 409);
  publish({ type: "connectors" });
  return json({ ok: true });
});
route("PATCH", "/api/connectors/:id/draft", async (req, p) => {
  const name = String((await body(req)).name ?? "").trim();
  if (!name) return bad("Give the account a name.");
  return renameDraft(p.id!, name) ? json({ ok: true }) : bad("not found", 404);
});
route("DELETE", "/api/connectors/:id/draft", async (_r, p) => {
  await dropDraft(p.id!);
  return json({ ok: true });
});
route("DELETE", "/api/connectors/:id", async (_r, p) => {
  const c = findConnector(p.id!);
  if (c) await forget(c);
  db.deleteConnector(p.id!);
  publish({ type: "connectors" });
  return json({ ok: true });
});
route("POST", "/api/connectors/:id/sign-in", async (req, p, _u, from) => {
  const c = findConnector(p.id!);
  if (!c) return bad("not found", 404);
  let callback = configuredRedirect(c) || (await callbackFor(from));
  const start = () => startSignIn(c, callback);
  try {
    const url = await start().catch((e) => {
      if (callback === LOCAL_CALLBACK || !(e instanceof RedirectRefused)) throw e;
      callback = LOCAL_CALLBACK;
      return start();
    });
    const comesBack = callback === LOCAL_CALLBACK ? localOwner(req, from.ip, from.viaServe) : callback === (await servedCallback());
    return json({ url, pasteBack: !comesBack });
  } finally {
    publish({ type: "connectors" });
  }
});
route("POST", "/api/connectors/:id/sign-in/finish", async (req) => {
  const { address } = await body<{ address?: string }>(req);
  let query: URLSearchParams;
  try {
    query = new URL(String(address ?? "").trim()).searchParams;
  } catch {
    return bad("That isn't the address from the sign-in page. Copy the whole address from the browser's address bar.");
  }
  if (!query.get("state")) return bad("That address has no sign-in code. Copy the address of the page you landed on after approving.");
  await finishConnectorSignIn(query);
  return json({ ok: true });
});
route("POST", "/api/connectors/:id/check", async (req, p) => {
  const c = findConnector(p.id!);
  if (!c) return bad("not found", 404);
  const { botId } = await body<{ botId?: string }>(req);
  await checkConnector(c, typeof botId === "string" ? botId : undefined);
  return json(connectorStatus());
});
route("DELETE", "/api/connectors/:id/sign-in", async (_r, p) => {
  const c = findConnector(p.id!);
  if (!c) return bad("not found", 404);
  return json({ confirmed: await signOut(c) });
});
route("GET", "/api/connectors/inherited", async (_r, _p, url) => {
  const cached = db.getSetting("plugins.inherited");
  if (cached && !url.searchParams.has("refresh")) return json(JSON.parse(cached));
  const scans = await Promise.all([
    scanClaudeInventory(SHARED_DIR, launchFor("claude")).catch(() => []),
    scanCodexInventory(SHARED_DIR, launchFor("codex")).catch(() => []),
  ]);
  const value = { scannedAt: Date.now(), servers: scans.flatMap((s) => s ?? []) };
  if (!stopping && !scans.includes(null)) db.setSetting("plugins.inherited", JSON.stringify(value));
  return json(value);
});

function messageParts(text?: string, fileIds?: string[]): MessagePart[] {
  const parts: MessagePart[] = [];
  for (const id of fileIds ?? []) {
    const f = db.getFile(id);
    if (f) parts.push({ type: "file", fileId: f.id, name: f.name, size: f.size });
  }
  if (text?.trim()) parts.push({ type: "text", text: text.trim() });
  return parts;
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

async function oauthCallback(url: URL): Promise<Response> {
  let title = "Sign-in didn't finish";
  let text = "Something went wrong. Go back to Fabs Bot and try again.";
  try {
    const c = await finishConnectorSignIn(url.searchParams);
    title = `Signed in to ${c.name}`;
    text = "You can close this tab and go back to Fabs Bot.";
  } catch (e) {
    if (e instanceof SignInError) text = e.message;
    else console.error("sign-in callback failed", (e as Error).message);
  }
  const page = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.5rem;line-height:1.5"><h1 style="font-size:1.4rem">${escapeHtml(title)}</h1><p>${escapeHtml(text)}</p></body>`;
  return new Response(page, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "no-store",
    },
  });
}

async function pairApp(req: Request): Promise<Response> {
  if (!sameOrigin(req)) return bad("cross-origin request refused", 403);
  if (!req.headers.get("content-type")?.startsWith("application/json")) return bad("expected application/json", 415);
  const length = positiveWhole(req.headers.get("content-length") ?? "");
  if (length === null || length > PAIR_BODY_MAX) return bad(`the pairing request needs a Content-Length of at most ${PAIR_BODY_MAX} bytes`, 413);
  const input = await req.json().catch(() => null);
  if (!redeemPairingCode(typeof input?.code === "string" ? input.code : "")) return bad(PAIRING_REFUSED, 403);
  const token = pairDevice(req.headers.get("user-agent") ?? "");
  publish({ type: "devices" });
  return Response.json({ token }, { headers: { "Cache-Control": "no-store" } });
}

type WsData = { deviceId: string | null; unsubscribe?: () => void; screenBotId?: string; surface?: ScreenSurface; viewer?: Viewer };
const sockets = new Set<ServerWebSocket<WsData>>();

function serveStatic(url: URL): Response {
  if (!existsSync(WEB_DIST)) {
    return new Response("This Fabs Bot install is missing its web app. Reinstall Fabs Bot, then open it again.", { status: 503 });
  }
  const p = within(WEB_DIST, decodeURIComponent(url.pathname.slice(1)));
  if (p && existsSync(p) && statSync(p).isFile()) {
    const cache = url.pathname.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache";
    const headers: Record<string, string> = { "Cache-Control": cache };
    if (isHtmlFilename(p)) headers["Content-Security-Policy"] = "frame-src 'self'";
    return new Response(Bun.file(p), { headers });
  }
  return new Response(Bun.file(join(WEB_DIST, "index.html")), {
    headers: { "Cache-Control": "no-cache", "Content-Security-Policy": "frame-src 'self'" },
  });
}

async function fetchHandler(req: Request, server: Server<WsData>, viaServe = false): Promise<Response | undefined> {
  const url = new URL(req.url);
  const ip = server.requestIP(req)?.address;

  // Agents on this PC call back into the app; never exposed beyond loopback.
  if (url.pathname.startsWith("/mcp/")) {
    if (viaServe || !isLoopback(ip) || req.headers.get("tailscale-user-login")) return new Response("forbidden", { status: 403 });
    return handleMcp(req, url.pathname.slice(5));
  }

  if (url.pathname === "/oauth/callback") return oauthCallback(url);

  if (url.pathname === "/pair") {
    if (req.method === "POST") return pairApp(req);
    if (req.method !== "GET") return new Response("method not allowed", { status: 405, headers: { Allow: "GET, POST" } });
    if (!redeemPairingCode(url.searchParams.get("code") ?? "")) return new Response(PAIRING_REFUSED, { status: 403 });
    const token = pairDevice(req.headers.get("user-agent") ?? "");
    publish({ type: "devices" });
    return new Response(null, { status: 302, headers: { Location: "/", "Set-Cookie": pairCookie(token) } });
  }

  const isApi = url.pathname.startsWith("/api/") || url.pathname.startsWith("/files/") || url.pathname === "/ws" || url.pathname === "/screen" || url.pathname === "/computer";
  if (isApi && !authorized(req, ip, viaServe)) return json({ error: "unpaired" }, 401);
  if (isApi && !sameOrigin(req)) return bad("cross-origin request refused", 403);
  if ((/^\/api\/threads\/[^/]+\/events$/.test(url.pathname) || url.pathname === "/api/usage") && !ownerOnly(req, ip, viaServe)) return bad("only available on this PC", 403);

  if (url.pathname === "/ws") {
    return server.upgrade(req, { data: { deviceId: deviceId(req) } }) ? undefined : new Response("expected websocket", { status: 400 });
  }

  if (url.pathname === "/screen" || url.pathname === "/computer") {
    const bot = db.getBot(url.searchParams.get("bot") ?? "");
    if (!bot) return bad("not found", 404);
    const surface: ScreenSurface = url.pathname === "/computer" ? "computer" : "browser";
    return server.upgrade(req, { data: { deviceId: deviceId(req), screenBotId: bot.id, surface } }) ? undefined : new Response("expected websocket", { status: 400 });
  }

  if (url.pathname.startsWith("/files/")) {
    const f = db.getFile(url.pathname.slice(7));
    if (!f || !existsSync(f.path)) return new Response("not found", { status: 404 });
    if (url.searchParams.has("visual")) return visualResponse(req, f, url);
    return new Response(Bun.file(f.path, { type: Bun.file(f.name.toLowerCase()).type }), {
      headers: fileHeaders(f.name, url.searchParams.has("download")),
    });
  }

  if (isApi) {
    for (const [method, re, keys, h] of routes) {
      if (method !== req.method) continue;
      const m = url.pathname.match(re);
      if (!m) continue;
      const params = Object.fromEntries(keys.map((k, i) => [k, decodeURIComponent(m[i + 1]!)]));
      try {
        return await h(req, params, url, { ip, viaServe });
      } catch (e) {
        if (e instanceof HttpError) return bad(e.message, e.status);
        if (e instanceof SignInError) return bad(e.message, 409);
        console.error(e);
        return bad((e as Error).message, 500);
      }
    }
    return bad("not found", 404);
  }

  return serveStatic(url);
}

const HEARTBEAT_MS = 15_000;
const heartbeat: ServerEvent = { type: "heartbeat", everyMs: HEARTBEAT_MS };

const websocket = {
  open(ws: ServerWebSocket<WsData>) {
    sockets.add(ws);
    if (ws.data.screenBotId) {
      ws.data.viewer = { botId: ws.data.screenBotId, deviceId: ws.data.deviceId, send: (data) => void ws.send(data), ready: true, pending: null };
      if (ws.data.surface === "computer") watchComputer(ws.data.viewer);
      else watchScreen(ws.data.viewer);
      return;
    }
    const hello: ServerEvent = {
      type: "hello",
      bots: db.listBots(),
      statuses: getStatuses(),
      threads: db.listThreads(),
      links: getLinks(),
      screens: listScreens(),
      chromium: !!findChromium(),
      computers: listComputers(),
      pins: db.listPins(),
    };
    ws.send(JSON.stringify(hello));
    ws.send(JSON.stringify(heartbeat));
    ws.send(JSON.stringify(linkPreviews()));
    ws.data.unsubscribe = subscribe((e) => ws.send(JSON.stringify(e)));
  },
  message(ws: ServerWebSocket<WsData>, raw: string | Buffer) {
    if (!ws.data.viewer) return;
    if (ws.data.surface === "computer") computerViewerMessage(ws.data.viewer, String(raw));
    else viewerMessage(ws.data.viewer, String(raw));
  },
  close(ws: ServerWebSocket<WsData>) {
    sockets.delete(ws);
    if (ws.data.viewer) return ws.data.surface === "computer" ? unwatchComputer(ws.data.viewer) : unwatchScreen(ws.data.viewer);
    ws.data.unsubscribe?.();
  },
};

function listen(hostname: string) {
  const s = Bun.serve<WsData>({ hostname, port: PORT, fetch: fetchHandler, websocket, idleTimeout: 255 });
  listeners.push(s);
  console.log(`  ↳ listening on http://${hostname.includes(":") ? `[${hostname}]` : hostname}:${s.port}`);
  return s;
}

ensureSharedUserMemory();
onboard();
for (const signal of ["SIGHUP", "SIGINT", "SIGTERM"]) process.on(signal, shutdown);
if (process.argv.includes("--stop-with-app")) process.stdin.on("end", shutdown).resume();
setInterval(() => publish(heartbeat), HEARTBEAT_MS);
setInterval(db.pruneEvents, 60 * 60_000);
console.log(`fabs-bot ${VERSION}`);
void providerInfo();
if (serveEnabled()) void applyServe();
if (process.env.FABS_HOST) {
  listen(process.env.FABS_HOST);
} else {
  // Loopback for this PC (and `tailscale serve`), plus the tailnet IP for your other devices. Never the LAN.
  listen("127.0.0.1");
  let tailnetBound = false;
  const bindTailnet = async () => {
    if (tailnetBound) return;
    const ts = await refreshTailscale();
    if (!ts.ip || stopping) return;
    try {
      listen(ts.ip);
      tailnetBound = true;
      console.log("  ↳ pair a device from This PC");
    } catch (e) {
      console.warn(`  could not bind ${ts.ip}:${PORT}`, (e as Error).message);
    }
  };
  await bindTailnet();
  setInterval(bindTailnet, 30_000);
}
