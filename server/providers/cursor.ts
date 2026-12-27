import type { McpServerConfig, SDKToolUseMessage, ToolApprovalRequest, TokenUsage } from "@cursor/sdk";
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dependencies } from "../../package.json";
import type { ProviderSignIn, TurnUsage } from "../../shared/types";
import { DATA_DIR } from "../config";
import { pluginKey } from "./agy";
import type { CursorEvent, CursorJob, CursorKey, CursorProblem, CursorReply } from "./cursor-worker";
import { approvalText, clip, parseJson, signalCli, spawnGroup, summarizeToolInput, unwrapToolCall } from "./spawn";
import type { Provider, RunOptions } from "./types";

const WORKER = join(import.meta.dir, "cursor-worker.ts");
const CURSOR_DIR = join(DATA_DIR, "cursor");
const KEY_FILE = join(CURSOR_DIR, "key.json");
const STOP_GRACE_MS = 3000;
const MODELS_DEADLINE_MS = 10_000;
const SIGN_IN_FIRST = "Cursor isn't signed in. Sign in under Settings → Providers → Cursor, then send the message again.";
const TOOL_NAMES: Record<string, string> = {
  shell: "Shell",
  read: "Read",
  edit: "Edit",
  delete: "Delete",
  grep: "Grep",
  glob: "Glob",
  ls: "LS",
  webSearch: "WebSearch",
  webFetch: "WebFetch",
  task: "Task",
  readTodos: "Plan",
  updateTodos: "Plan",
};
const APPROVAL_NAMES = { shell: "Shell", write: "Edit", delete: "Delete", read: "Read" };

function saveKey(key: CursorKey) {
  mkdirSync(CURSOR_DIR, { recursive: true });
  chmodSync(CURSOR_DIR, 0o700);
  rmSync(KEY_FILE, { force: true });
  writeFileSync(KEY_FILE, JSON.stringify(key), { mode: 0o600 });
}

function savedKey(): CursorKey | null {
  try {
    const key = JSON.parse(readFileSync(KEY_FILE, "utf8")) as CursorKey;
    return key.apiKey ? key : null;
  } catch {
    return null;
  }
}

const expired = (key: CursorKey) => (key.apiKeyExpiresAtMs ?? Infinity) <= Date.now();

function usableKey(): string | null {
  const key = savedKey();
  return key && !expired(key) ? key.apiKey : null;
}

interface WorkerOptions {
  cwd: string;
  env?: Record<string, string>;
  signal: AbortSignal;
}

async function runWorker(job: CursorJob, o: WorkerOptions, onEvent: (event: CursorEvent, reply: (msg: CursorReply) => void) => void) {
  const proc = await spawnGroup([process.execPath, WORKER], { ...o, env: { ...o.env, CURSOR_DATA_DIR: CURSOR_DIR } });
  if (!proc) return "";
  const write = (msg: CursorJob | CursorReply) => {
    try {
      proc.stdin.write(`${JSON.stringify(msg)}\n`);
      void proc.stdin.flush();
    } catch {}
  };
  let force: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    write({ type: "stop" });
    force = setTimeout(() => signalCli(proc, "SIGKILL"), STOP_GRACE_MS);
  };
  write(job);
  o.signal.addEventListener("abort", stop, { once: true });
  if (o.signal.aborted) stop();

  let stderr = "";
  const errPump = (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of proc.stderr) stderr = (stderr + decoder.decode(chunk, { stream: true })).slice(-4000);
  })();
  const decoder = new TextDecoder();
  let buf = "";
  for await (const chunk of proc.stdout) {
    buf += decoder.decode(chunk, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const event = parseJson(buf.slice(0, nl)) as CursorEvent | null;
      buf = buf.slice(nl + 1);
      if (event?.type) onEvent(event, write);
    }
  }
  await proc.exited;
  signalCli(proc, "SIGKILL");
  await errPump;
  clearTimeout(force);
  o.signal.removeEventListener("abort", stop);
  return stderr.trim();
}

let signingIn: { ctrl: AbortController; url: string } | null = null;
let signInProblem = "";
const rejectedKeys = new Set<string>();

const signIn = {
  status(): ProviderSignIn {
    if (signingIn?.url) return { state: "waiting", url: signingIn.url };
    const key = savedKey();
    if (!key) return { state: "signed-out", problem: signInProblem };
    if (expired(key)) return { state: "signed-out", problem: signInProblem || "Your sign-in expired. Sign in again." };
    if (rejectedKeys.has(key.apiKey)) return { state: "signed-out", problem: signInProblem || "Cursor no longer accepts this sign-in. Sign in again." };
    return { state: "signed-in", account: key.email, expiresAt: key.apiKeyExpiresAtMs };
  },

  async start(onEnd: () => void) {
    signingIn?.ctrl.abort();
    const flow = { ctrl: new AbortController(), url: "" };
    signingIn = flow;
    signInProblem = "";
    let problem = "";
    const linkReady = Promise.withResolvers<void>();
    void runWorker({ type: "sign-in", keyName: "Fabs Bot" }, { cwd: tmpdir(), signal: flow.ctrl.signal }, (event) => {
      if (event.type === "problem") problem = event.detail;
      if (event.type === "key" && signingIn === flow) saveKey(event.key);
      if (event.type !== "url") return;
      flow.url = event.url;
      linkReady.resolve();
    })
      .catch((e: Error) => (problem = e.message))
      .then(() => {
        linkReady.resolve();
        if (signingIn !== flow) return;
        signingIn = null;
        signInProblem = signIn.status().state === "signed-in" ? "" : problem || "The sign-in didn't finish. Try again.";
        onEnd();
      });
    await linkReady.promise;
  },

  async forget() {
    signingIn?.ctrl.abort();
    signingIn = null;
    signInProblem = "";
    rmSync(KEY_FILE, { force: true });
  },
};

function pluginServer(c: RunOptions["connectors"][number], env: Record<string, string>): McpServerConfig {
  if (c.kind !== "http") return { type: "stdio", command: c.command, args: c.args, env: c.env };
  const token = c.tokenEnv ? env[c.tokenEnv] : undefined;
  return { type: "http", url: c.url, headers: token ? { ...c.headers, Authorization: `Bearer ${token}` } : c.headers };
}

function mcpServers(o: RunOptions) {
  const servers: Record<string, McpServerConfig> = {};
  for (const c of o.connectors) servers[pluginKey(c)] = pluginServer(c, o.launch.env);
  servers.fabsbot = { type: "http", url: o.mcpUrl };
  return servers;
}

function toolParameters(o: RunOptions) {
  const tools = (o.teamToolSchemas ?? []).map((t) => `- ${t.name}: ${JSON.stringify(t.inputSchema)}`);
  return ["Parameters of the fabsbot tools, as JSON Schema:", ...tools].join("\n");
}

function workerEnv(o: RunOptions) {
  const tokens = new Set(o.connectors.map((c) => c.tokenEnv));
  return Object.fromEntries(Object.entries(o.launch.env).filter(([name]) => !tokens.has(name)));
}

export function describeCursorTool(call: Pick<SDKToolUseMessage, "name" | "args">, scrub?: (s: string) => string) {
  const args = (call.args ?? {}) as { providerIdentifier?: string; toolName?: string; args?: unknown; globPattern?: string };
  if (call.name === "mcp") return unwrapToolCall(args.providerIdentifier ?? "mcp", args.toolName ?? "tool", args.args, scrub);
  const name = TOOL_NAMES[call.name] ?? call.name;
  return { name, summary: summarizeToolInput(name, args.globPattern ? { pattern: args.globPattern } : args, scrub) };
}

function describeApproval(request: ToolApprovalRequest, scrub = (s: string) => s) {
  if (request.kind !== "mcp") return { name: APPROVAL_NAMES[request.kind], summary: scrub(approvalText(request)) };
  return { name: unwrapToolCall(request.serverName, request.toolName, request.args, scrub).name, summary: scrub(approvalText(request.args)) };
}

export const isTeamTool = (request: ToolApprovalRequest, teamTools: string[]) =>
  request.kind === "mcp" && request.serverName === "fabsbot" && teamTools.includes(request.toolName);

async function mayRun(o: RunOptions, request: ToolApprovalRequest) {
  if (isTeamTool(request, o.teamTools ?? [])) return true;
  const { name, summary } = describeApproval(request, o.scrub);
  return (await o.approve?.(name, summary).catch(() => "deny")) === "allow";
}

interface ToolResult {
  status?: string;
  error?: { message?: string };
  value?: { isError?: boolean; content?: { text?: { text?: string } }[] };
}

function toolEnd(call: SDKToolUseMessage) {
  const result = call.result as ToolResult | undefined;
  const error = call.status === "error" || result?.status === "error" || !!result?.value?.isError;
  return { error, summary: error ? result?.error?.message ?? result?.value?.content?.[0]?.text?.text : undefined };
}

export function cursorUsage(u: TokenUsage): TurnUsage {
  return {
    inputTokens: Math.max(0, u.inputTokens - u.cacheReadTokens - u.cacheWriteTokens),
    cacheReadTokens: u.cacheReadTokens,
    cacheWriteTokens: u.cacheWriteTokens,
    outputTokens: u.outputTokens,
    costUsd: null,
  };
}

const PROBLEMS: Record<Exclude<CursorProblem, "other">, (model: string) => string> = {
  "signed-out": () => SIGN_IN_FIRST,
  "lost-session": () => "Cursor no longer has this chat's session. Send the message again: the next turn starts a new session with the whole chat.",
  "unknown-model": (model) => `Your Cursor plan doesn't have the model "${model}". Pick another model for this bot.`,
};

export const cursor: Provider = {
  id: "cursor",
  label: "Cursor",
  bin: "",
  version: dependencies["@cursor/sdk"],
  supportsTools: true,
  resumable: true,
  requiresModel: true,
  note: "Works with a Cursor or Grok subscription. Models come from your plan.",
  models: [],
  signIn,

  async listModels() {
    const apiKey = usableKey();
    if (!apiKey) return [];
    const rejectedBefore = rejectedKeys.has(apiKey);
    let models: { id: string; name: string }[] = [];
    await runWorker({ type: "models", apiKey }, { cwd: tmpdir(), signal: AbortSignal.timeout(MODELS_DEADLINE_MS) }, (event) => {
      if (event.type === "problem" && event.problem === "signed-out") rejectedKeys.add(apiKey);
      if (event.type !== "models") return;
      models = event.models;
      if (rejectedBefore) rejectedKeys.delete(apiKey);
    }).catch(() => {});
    return models;
  },

  async run(o, emit) {
    const fail = (message: string) => {
      emit({ type: "error", message });
      emit({ type: "done" });
    };
    const apiKey = usableKey();
    if (!apiKey) return fail(SIGN_IN_FIRST);
    if (!o.bot.model) return fail("Pick a model for this bot first: Edit bot → Model.");

    const sessionId = o.sessionId ?? `agent-${crypto.randomUUID()}`;
    const job: CursorJob = {
      type: "turn",
      apiKey,
      model: o.bot.model,
      prompt: `<instructions>\n${o.systemPrompt}\n\n${toolParameters(o)}\n</instructions>\n\n${o.prompt}`,
      sessionId,
      resume: !!o.sessionId,
      sessionDir: join(CURSOR_DIR, "sessions", sessionId),
      cwd: o.cwd,
      dirs: o.addDirs,
      mcpServers: mcpServers(o),
      ask: o.bot.autonomy === "ask",
    };
    let speaking = false;
    let ended = false;
    let problem = "";
    const stderr = await runWorker(job, { cwd: o.cwd, env: workerEnv(o), signal: o.signal }, (event, reply) => {
      switch (event.type) {
        case "session":
          emit({ type: "session", id: sessionId });
          break;
        case "approval":
          void mayRun(o, event.request).then((allow) => reply({ type: "decision", id: event.id, allow }));
          break;
        case "message": {
          const { message } = event;
          if (message.type === "assistant") {
            if (!speaking) emit({ type: "text.break" });
            for (const block of message.message.content) if (block.type === "text") emit({ type: "text", text: block.text });
          }
          if (message.type === "tool_call") {
            emit({ type: "tool.start", id: message.call_id, ...describeCursorTool(message, o.scrub) });
            if (message.status !== "running") emit({ type: "tool.end", id: message.call_id, ...toolEnd(message) });
          }
          speaking = message.type === "assistant";
          break;
        }
        case "result":
          ended = true;
          if (o.signal.aborted || event.result.status === "cancelled") emit({ type: "error", message: "Stopped." });
          else if (event.result.status === "error") emit({ type: "error", message: clip(event.result.error?.message ?? "Cursor stopped with an error.", 400) });
          emit({ type: "done", usage: event.result.usage && cursorUsage(event.result.usage) });
          break;
        case "problem":
          if (event.problem === "lost-session") emit({ type: "session", id: null });
          if (event.problem === "signed-out") rejectedKeys.add(apiKey);
          problem = event.problem === "other" ? event.detail : PROBLEMS[event.problem](o.bot.model);
          break;
      }
    });
    if (ended) return;
    fail(o.signal.aborted ? "Stopped." : clip(problem || stderr || "Cursor stopped before it finished.", 400));
  },
};
