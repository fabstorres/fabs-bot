import { Agent, AgentNotFoundError, AuthenticationError, Cursor, type AgentOptions, type McpServerConfig, type SDKMessage, type ToolApprovalRequest, type RunResult } from "@cursor/sdk";
import { SqliteLocalAgentStore } from "@cursor/sdk/sqlite";
import { createInterface } from "node:readline";

export interface CursorKey {
  apiKey: string;
  email?: string;
  apiKeyExpiresAtMs?: number;
}

export type CursorJob =
  | { type: "sign-in"; keyName: string }
  | { type: "models"; apiKey: string }
  | {
      type: "turn";
      apiKey: string;
      model: string;
      prompt: string;
      sessionId: string;
      resume: boolean;
      sessionDir: string;
      cwd: string;
      dirs: string[];
      mcpServers: Record<string, McpServerConfig>;
      ask: boolean;
    };

type Turn = Extract<CursorJob, { type: "turn" }>;

export type CursorProblem = "signed-out" | "lost-session" | "unknown-model" | "other";

export type CursorEvent =
  | { type: "url"; url: string }
  | { type: "key"; key: CursorKey }
  | { type: "models"; models: { id: string; name: string }[] }
  | { type: "session" }
  | { type: "message"; message: SDKMessage }
  | { type: "approval"; id: string; request: ToolApprovalRequest }
  | { type: "result"; result: RunResult }
  | { type: "problem"; problem: CursorProblem; detail: string };

export type CursorReply = { type: "decision"; id: string; allow: boolean } | { type: "stop" };

const ASK_TOOLS = ["shell", "delete", "read", "grep", "glob", "ls", "mcp", "webSearch", "webFetch", "readTodos", "updateTodos"];

const stop = new AbortController();
const decisions = new Map<string, (allow: boolean) => void>();
const send = (event: CursorEvent) => process.stdout.write(`${JSON.stringify(event)}\n`);

class UnknownModel extends Error {}

function askUser(request: ToolApprovalRequest) {
  const id = crypto.randomUUID();
  const { promise, resolve } = Promise.withResolvers<boolean>();
  decisions.set(id, resolve);
  send({ type: "approval", id, request });
  return promise.then((allow) => (allow ? { kind: "approved" as const } : { kind: "rejected" as const, reason: "The user didn't allow this." }));
}

async function pickModel(apiKey: string, id: string) {
  const model = (await Cursor.models.list({ apiKey })).find((m) => m.id === id);
  if (!model) throw new UnknownModel(id);
  const preset = model.variants?.find((v) => v.isDefault) ?? model.variants?.[0];
  return { id, params: preset?.params };
}

async function runTurn(turn: Turn) {
  const options: AgentOptions = {
    apiKey: turn.apiKey,
    model: await pickModel(turn.apiKey, turn.model),
    mcpServers: turn.mcpServers,
    ...(turn.ask ? { tools: ASK_TOOLS } : {}),
    local: {
      cwd: turn.cwd,
      dirs: turn.dirs,
      store: await SqliteLocalAgentStore.open({ stateRoot: turn.sessionDir, workspaceRef: turn.cwd }),
      settingSources: turn.ask ? [] : ["project"],
      ...(turn.ask ? { onToolApproval: askUser } : {}),
    },
  };
  const agent = turn.resume ? await Agent.resume(turn.sessionId, options) : await Agent.create({ ...options, agentId: turn.sessionId });
  try {
    const run = await agent.send(turn.prompt, { signal: stop.signal });
    send({ type: "session" });
    for await (const message of run.stream()) send({ type: "message", message });
    send({ type: "result", result: await run.wait() });
  } finally {
    await agent[Symbol.asyncDispose]();
  }
}

async function start(job: CursorJob) {
  switch (job.type) {
    case "sign-in":
      return send({
        type: "key",
        key: await Cursor.auth.login({
          openBrowser: false,
          store: null,
          apiKeyName: job.keyName,
          onLoginUrl: (url) => send({ type: "url", url }),
          signal: stop.signal,
        }),
      });
    case "models":
      return send({ type: "models", models: (await Cursor.models.list({ apiKey: job.apiKey })).map((m) => ({ id: m.id, name: m.displayName })) });
    case "turn":
      return runTurn(job);
  }
}

function problemOf(e: unknown): CursorProblem {
  if (e instanceof AuthenticationError) return "signed-out";
  if (e instanceof AgentNotFoundError) return "lost-session";
  if (e instanceof UnknownModel) return "unknown-model";
  return "other";
}

function finish(e?: unknown) {
  if (e) send({ type: "problem", problem: problemOf(e), detail: e instanceof Error ? e.message : String(e) });
  process.stdout.write("", () => process.exit(0));
}

if (import.meta.main) {
  let started = false;
  const input = createInterface({ input: process.stdin });
  input.on("line", (line) => {
    if (!started) {
      started = true;
      start(JSON.parse(line) as CursorJob).then(() => finish(), finish);
      return;
    }
    const reply = JSON.parse(line) as CursorReply;
    if (reply.type === "stop") return stop.abort();
    decisions.get(reply.id)?.(reply.allow);
    decisions.delete(reply.id);
  });
  input.on("close", () => stop.abort());
}
