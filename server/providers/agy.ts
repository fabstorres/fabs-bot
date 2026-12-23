import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { version } from "../../package.json";
import type { ModelOption, TurnUsage } from "../../shared/types";
import { clip, parseJson, signalCli, spawnGroup, spawnLines, summarizeToolInput, tokenCount, unwrapToolCall } from "./spawn";
import { serverKey, type Launch, type Provider, type RunConnector, type RunOptions } from "./types";

const AUTH_REQUIRED = -32000;
const RESOURCE_NOT_FOUND = -32002;
const STOP_GRACE_MS = 3000;
const MODELS_DEADLINE_MS = 30_000;
const KIND_NAMES: Record<string, string> = { execute: "Shell", read: "Read", edit: "Edit", delete: "Edit", move: "Edit", search: "Grep", fetch: "WebFetch", think: "Plan" };
const NATIVE_FIELDS: Record<string, string> = { CommandLine: "command", TargetFile: "file_path", AbsolutePath: "path", DirectoryPath: "path", Path: "path", Query: "query", Url: "url", toolSummary: "description" };
const ASK_HOOK_PREFIX = "fabs-bot-agy-ask-";

const running = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

function clearAskHooks() {
  for (const name of readdirSync(tmpdir())) {
    const pid = name.startsWith(ASK_HOOK_PREFIX) ? Number(name.slice(ASK_HOOK_PREFIX.length).split("-")[0]) : 0;
    if (pid > 0 && !running(pid)) rmSync(join(tmpdir(), name), { recursive: true, force: true });
  }
}

export function askHookDir() {
  clearAskHooks();
  const dir = mkdtempSync(join(tmpdir(), `${ASK_HOOK_PREFIX}${process.pid}-`));
  const ask = { matcher: "write_file|edit_file", hooks: [{ type: "command", command: `echo '{"decision":"force_ask"}'` }] };
  mkdirSync(join(dir, ".agents"));
  writeFileSync(join(dir, ".agents", "hooks.json"), JSON.stringify({ [`fabs-bot-ask-${crypto.randomUUID()}`]: { PreToolUse: [ask] } }));
  return dir;
}

class AcpError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

interface AcpHandlers {
  onUpdate(update: any): void;
  onPermission(params: any): Promise<unknown>;
}

async function startAcp(cmd: string[], o: RunOptions, handlers: AcpHandlers) {
  const proc = await spawnGroup(cmd, { cwd: o.cwd, signal: o.signal, env: agyEnv(o) });
  if (!proc) return null;
  const pending = new Map<number, { resolve(result: any): void; reject(error: Error): void }>();
  let lastId = 0;
  let closed = false;
  let stderr = "";

  const write = (msg: object) => {
    if (closed) return;
    try {
      proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
      void proc.stdin.flush();
    } catch {}
  };

  const answer = async (msg: any) => {
    if (msg.method !== "session/request_permission") return write({ id: msg.id, error: { code: -32601, message: `Fabs Bot doesn't handle ${msg.method}.` } });
    const result = await handlers.onPermission(msg.params ?? {}).catch(() => ({ outcome: { outcome: "cancelled" } }));
    write({ id: msg.id, result });
  };

  const receive = (msg: any) => {
    if (msg.method && msg.id !== undefined) return void answer(msg);
    if (msg.method === "session/update") return handlers.onUpdate(msg.params?.update ?? {});
    const waiter = pending.get(msg.id);
    if (!waiter) return;
    pending.delete(msg.id);
    if (msg.error) waiter.reject(new AcpError(msg.error.code, String(msg.error.message ?? "agy error")));
    else waiter.resolve(msg.result ?? {});
  };

  const errPump = (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of proc.stderr) stderr = (stderr + decoder.decode(chunk, { stream: true })).slice(-4000);
  })();

  const reading = (async () => {
    const decoder = new TextDecoder();
    let buf = "";
    for await (const chunk of proc.stdout) {
      buf += decoder.decode(chunk, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const msg = parseJson(buf.slice(0, nl));
        buf = buf.slice(nl + 1);
        if (msg) receive(msg);
      }
    }
    const code = await proc.exited;
    await errPump;
    closed = true;
    const gone = new Error(stderr.trim() || `agy exited with code ${code}`);
    for (const waiter of pending.values()) waiter.reject(gone);
    pending.clear();
  })();

  return {
    request(method: string, params: object): Promise<any> {
      if (closed) return Promise.reject(new Error(stderr.trim() || "agy has stopped."));
      return new Promise((resolve, reject) => {
        const id = ++lastId;
        pending.set(id, { resolve, reject });
        write({ id, method, params });
      });
    },
    notify(method: string, params: object) {
      write({ method, params });
    },
    async close() {
      closed = true;
      try {
        void proc.stdin.end();
      } catch {}
      signalCli(proc, "SIGTERM");
      await Promise.race([proc.exited, Bun.sleep(STOP_GRACE_MS)]);
      signalCli(proc, "SIGKILL");
      await reading;
    },
  };
}

function unsupported(caps: any): string | null {
  if (!caps?.mcpCapabilities?.http) return "give bots their team tools";
  if (!caps?.sessionCapabilities?.resume) return "resume a chat";
  if (!caps?._meta?.antigravity?.systemPrompt?.append) return "take a bot's instructions";
  return null;
}

export const pluginKey = (c: RunConnector) => (/^fabsbot(_|$)/.test(serverKey(c)) ? `plugin_${serverKey(c)}` : serverKey(c));
const mcpNames = (o: RunOptions) => ["fabsbot", ...o.connectors.map(pluginKey)];

function agyEnv(o: RunOptions) {
  const tokens = new Set(o.connectors.map((c) => c.tokenEnv));
  return Object.fromEntries(Object.entries(o.launch.env).filter(([name]) => !tokens.has(name)));
}

function mcpServers(o: RunOptions) {
  const pairs = (values: Record<string, string>) => Object.entries(values).map(([name, value]) => ({ name, value }));
  return [
    { type: "http", name: "fabsbot", url: o.mcpUrl, headers: [] },
    ...o.connectors.map((c) => {
      if (c.kind !== "http") return { name: pluginKey(c), command: c.command, args: c.args, env: pairs(c.env) };
      const token = c.tokenEnv ? o.launch.env[c.tokenEnv] : undefined;
      return { type: "http", name: pluginKey(c), url: c.url, headers: pairs(token ? { ...c.headers, Authorization: `Bearer ${token}` } : c.headers) };
    }),
  ];
}

function plainInput(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  return Object.fromEntries(Object.entries(input).map(([key, value]) => [NATIVE_FIELDS[key] ?? key, value]));
}

export function describeAgyTool(call: any, servers: string[], scrub?: (s: string) => string): { name: string; summary: string } {
  const tool = typeof call.name === "string" ? call.name : "";
  const raw = call.rawInput ?? {};
  if (tool === "call_mcp_tool" && typeof raw.ServerName === "string") return unwrapToolCall(raw.ServerName, String(raw.ToolName ?? ""), raw.Arguments, scrub);
  const input = plainInput(raw);
  const server = [...servers].sort((a, b) => b.length - a.length).find((s) => tool.startsWith(`mcp_${s}_`));
  if (server) return unwrapToolCall(server, tool.slice(`mcp_${server}_`.length), input, scrub);
  const title = String(call.title ?? "").trim();
  const name = KIND_NAMES[call.kind] ?? (clip(tool || title, 60) || "Tool");
  return { name, summary: summarizeToolInput(name, input, scrub) || clip(scrub ? scrub(title) : title) };
}

export const isTeamTool = (call: any, teamTools: string[]) => call.kind === "other" && teamTools.some((tool) => call.name === `mcp_fabsbot_${tool}`);

function toolText(content: unknown): string | undefined {
  if (!Array.isArray(content)) return undefined;
  const text = content.find((c) => c?.content?.type === "text")?.content?.text;
  return typeof text === "string" ? text : undefined;
}

export function agyUsage(u: any): TurnUsage | undefined {
  if (!u || typeof u !== "object") return undefined;
  return {
    inputTokens: tokenCount(u.inputTokens),
    cacheReadTokens: tokenCount(u.cachedReadTokens),
    cacheWriteTokens: tokenCount(u.cachedWriteTokens),
    outputTokens: tokenCount(u.outputTokens),
    costUsd: null,
  };
}

const lostSession = (e: unknown) => e instanceof AcpError && (e.code === RESOURCE_NOT_FOUND || /failed to read session/i.test(e.message));

function readable(e: unknown): string {
  if (e instanceof AcpError && e.code === AUTH_REQUIRED) return "agy isn't signed in. Run `agy login` in a terminal on this PC, then send the message again.";
  return clip(e instanceof Error ? e.message : String(e), 400);
}

async function decide(o: RunOptions, request: any) {
  const options: any[] = Array.isArray(request.options) ? request.options : [];
  const choose = (...kinds: string[]) => {
    const option = kinds.map((kind) => options.find((x) => x?.kind === kind)).find(Boolean);
    return { outcome: option ? { outcome: "selected", optionId: option.optionId } : { outcome: "cancelled" } };
  };
  const call = request.toolCall ?? {};
  if (String(call.toolCallId).startsWith("interaction_")) return { outcome: { outcome: "cancelled" } };
  if (o.bot.autonomy === "full" || isTeamTool(call, o.teamTools ?? [])) return choose("allow_once", "allow_always");
  const tool = describeAgyTool(call, mcpNames(o), o.scrub);
  const decision = await o.approve?.(tool.name, tool.summary).catch(() => "deny");
  if (o.signal.aborted) return { outcome: { outcome: "cancelled" } };
  return decision === "allow" ? choose("allow_once", "allow_always") : choose("reject_once", "reject_always");
}

export async function agyModels(launch: Launch): Promise<ModelOption[]> {
  const models: ModelOption[] = [];
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), MODELS_DEADLINE_MS);
  try {
    await spawnLines({
      cmd: [launch.bin, "models"],
      cwd: homedir(),
      env: launch.env,
      signal: ctrl.signal,
      onLine(line) {
        const m = line.match(/^(\S+)\t(.+)$/);
        if (m) models.push({ id: m[1]!, name: m[2]!.trim() });
      },
    });
  } catch {
  } finally {
    clearTimeout(timer);
  }
  return models;
}

export const agy: Provider = {
  id: "agy",
  label: "Antigravity CLI",
  bin: "agy",
  supportsTools: true,
  resumable: true,
  requiresModel: true,
  note: "Runs `agy acp`. Sign in once with `agy login` in a terminal. Models come from `agy models`.",
  models: [],
  listModels: agyModels,

  async run(o, emit) {
    if (!o.bot.model) {
      emit({ type: "error", message: "Pick a model for this bot first: Edit bot → Model." });
      return emit({ type: "done" });
    }
    const askDir = o.bot.autonomy === "ask" ? askHookDir() : null;
    const dropAskDir = () => {
      if (askDir) rmSync(askDir, { recursive: true, force: true });
    };
    const dirs = askDir ? [...o.addDirs, askDir] : o.addDirs;
    const cmd = [o.launch.bin, "acp", ...o.launch.args, ...dirs.flatMap((dir) => ["--add-dir", dir])];
    if (o.bot.autonomy === "full") cmd.push("--dangerously-skip-permissions");

    let sessionId = o.sessionId;
    let messageId: unknown;
    let turnUsage: unknown;
    const endTool = (u: any) => {
      if (u.status !== "completed" && u.status !== "failed") return;
      const error = u.status === "failed";
      emit({ type: "tool.end", id: u.toolCallId, error, summary: error ? toolText(u.content) : undefined });
    };
    const conn = await startAcp(cmd, o, {
      onUpdate(u) {
        switch (u.sessionUpdate) {
          case "agent_message_chunk":
            if (u.content?.type !== "text" || typeof u.content.text !== "string") break;
            if (u.messageId !== messageId) emit({ type: "text.break" });
            messageId = u.messageId;
            emit({ type: "text", text: u.content.text });
            break;
          case "tool_call":
            emit({ type: "tool.start", id: u.toolCallId, ...describeAgyTool(u, mcpNames(o), o.scrub) });
            endTool(u);
            break;
          case "tool_call_update":
            endTool(u);
            break;
          case "usage_update":
            turnUsage = u._meta?.antigravity?.turnUsage ?? turnUsage;
            break;
        }
      },
      onPermission: (request) => decide(o, request),
    });
    if (!conn) {
      dropAskDir();
      emit({ type: "error", message: "Stopped." });
      return emit({ type: "done" });
    }

    let stopTimer: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      if (sessionId) conn.notify("session/cancel", { sessionId });
      stopTimer = setTimeout(() => void conn.close(), sessionId ? STOP_GRACE_MS : 0);
    };
    const request = (method: string, params: object) => {
      if (o.signal.aborted) throw new Error("Stopped.");
      return conn.request(method, params);
    };
    o.signal.addEventListener("abort", stop, { once: true });
    try {
      const init = await request("initialize", {
        protocolVersion: 1,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: "fabs-bot", title: "Fabs Bot", version },
      });
      const missing = unsupported(init.agentCapabilities);
      if (missing) throw new Error(`Update agy: version ${init.agentInfo?.version ?? "unknown"} can't ${missing} for Fabs Bot. Run \`agy update\` in a terminal.`);
      const setup = { cwd: o.cwd, mcpServers: mcpServers(o), _meta: { antigravity: { systemPrompt: { append: o.systemPrompt }, eagerMcpServers: ["fabsbot"] } } };
      if (sessionId) {
        await request("session/resume", { sessionId, ...setup }).catch((e) => {
          if (!lostSession(e)) throw e;
          emit({ type: "session", id: null });
          throw new Error("agy no longer has this chat's session. Send the message again: the next turn starts a new session with the whole chat.");
        });
      } else sessionId = String((await request("session/new", setup)).sessionId);
      await request("session/set_model", { sessionId, modelId: o.bot.model }).catch((e) => {
        throw new Error(`agy can't use the model "${o.bot.model}" (${readable(e)}). Pick another model for this bot.`);
      });
      emit({ type: "session", id: sessionId });
      const result = await request("session/prompt", { sessionId, prompt: [{ type: "text", text: o.prompt }] });
      if (result.stopReason === "cancelled" || o.signal.aborted) emit({ type: "error", message: "Stopped." });
      else if (result.stopReason === "refusal") emit({ type: "error", message: "agy refused to go on with this turn." });
      emit({ type: "done", usage: agyUsage(result.usage ?? turnUsage) });
    } catch (e) {
      emit({ type: "error", message: o.signal.aborted ? "Stopped." : readable(e) });
      emit({ type: "done" });
    } finally {
      clearTimeout(stopTimer);
      o.signal.removeEventListener("abort", stop);
      await conn.close();
      dropAskDir();
    }
  },
};
