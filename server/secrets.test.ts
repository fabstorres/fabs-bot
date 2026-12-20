import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Bot, MessagePart } from "../shared/types";
import type { RunOptions } from "./providers/types";

const scratch = mkdtempSync(join(tmpdir(), "fabs-secrets-test-"));
process.env.FABS_DATA_DIR = join(scratch, "data");
process.env.FABS_WORK_ROOT = join(scratch, "work");
const db = await import("./db");
const { envKeyProblem, listSecrets, saveSecret, scrubBotSecrets, secretsFile } = await import("./secrets");
const { handleMcp } = await import("./mcp");
const { messageBot, postUserMessage, turnsByToken } = await import("./orchestrator");
const { subscribe } = await import("./bus");
const { providers } = await import("./providers");
const { summarizeToolInput } = await import("./providers/spawn");

const SECRET = "demo_secret_token_987654";

const chief: Bot = db.saveBot({
  id: crypto.randomUUID(),
  name: "Chief",
  label: "",
  role: "",
  instructions: "",
  shape: "blob",
  color: "#888888",
  provider: "claude",
  model: "claude-haiku-5-5",
  cwd: join(scratch, "work", "chief"),
  autonomy: "full",
  connectorIds: [],
  isTeamLead: false,
});

async function requestSecret(args: Record<string, unknown>) {
  const thread = db.createThread("direct", [chief.id]);
  const parts: MessagePart[] = [];
  const token = crypto.randomUUID();
  turnsByToken.set(token, {
    token,
    turnId: crypto.randomUUID(),
    botId: chief.id,
    threadId: thread.id,
    depth: 0,
    hops: 0,
    signal: new AbortController().signal,
    messageId: "",
    editParts: (edit) => edit(parts),
    addPart: (part) => parts.push(part) - 1,
    updatePart: (i, part) => (parts[i] = part),
  });
  const req = new Request("http://test/mcp", {
    method: "POST",
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "request_secret", arguments: args } }),
  });
  const res = (await (await handleMcp(req, token)).json()) as { result: { isError?: boolean; content: { text: string }[] } };
  turnsByToken.delete(token);
  return { result: res.result, parts };
}

test("env keys that steer the system, the bot's CLI or Fabs Bot are refused", async () => {
  expect(envKeyProblem("BLOTATO_API_KEY")).toBeNull();
  for (const name of ["PATH", "HOME", "LD_PRELOAD", "LD_LIBRARY_PATH", "DYLD_INSERT_LIBRARIES", "NODE_OPTIONS", "BUN_INSTALL", "FABS_DATA_DIR", "ANTHROPIC_BASE_URL", "http_proxy", "Path"]) {
    expect(envKeyProblem(name)).toContain("reserved");
  }
  for (const name of ["1KEY", "BAD-NAME", "WITH SPACE", "", "A".repeat(65)]) {
    expect(envKeyProblem(name)).toContain("isn't a valid variable name");
  }

  const refused = await requestSecret({ name: "Path", env_key: "LD_PRELOAD" });
  expect(refused.result.isError).toBe(true);
  expect(refused.parts).toEqual([]);
});

test("saved secrets live in a 0600 file and listings carry names only", () => {
  saveSecret(chief.id, "DEMO_API_KEY", "Demo API key", SECRET);
  expect(statSync(secretsFile).mode & 0o777).toBe(0o600);
  expect(readFileSync(secretsFile, "utf8")).toContain(SECRET);
  expect(JSON.stringify(listSecrets(chief.id))).not.toContain(SECRET);
  expect(listSecrets(chief.id)).toEqual([{ envKey: "DEMO_API_KEY", name: "Demo API key", updatedAt: expect.any(Number) }]);
});

test("a bot gets its secret in env only, and an echoed value never reaches stored messages", async () => {
  saveSecret(chief.id, "DEMO_API_KEY", "Demo API key", SECRET);
  const card = await requestSecret({ name: "Demo API key", env_key: "DEMO_API_KEY" });
  expect(JSON.stringify(card.parts)).not.toContain(SECRET);

  let seen: RunOptions | null = null;
  const run = providers.claude.run;
  providers.claude.run = async (opts, emit) => {
    seen = opts;
    emit({ type: "session", id: crypto.randomUUID() });
    emit({ type: "tool.start", id: "t1", name: "Bash", summary: `echo ${SECRET}` });
    emit({ type: "tool.end", id: "t1" });
    emit({ type: "text", text: `The key is ${SECRET}.` });
  };
  try {
    const thread = db.createThread("direct", [chief.id]);
    await postUserMessage(thread.id, [{ type: "text", text: "check DEMO_API_KEY" }]);
    for (let i = 0; i < 300 && !db.listMessages(thread.id).some((m) => m.author === "bot" && m.status === "done"); i++) await Bun.sleep(10);
    const opts = seen as RunOptions | null;
    expect(opts?.launch.env.DEMO_API_KEY).toBe(SECRET);
    expect(opts?.prompt).not.toContain(SECRET);
    expect(opts?.systemPrompt).not.toContain("DEMO_API_KEY");
    expect(opts?.prompt).toContain("Saved secrets in env: DEMO_API_KEY");
    expect(opts?.systemPrompt).not.toContain(SECRET);
    const stored = JSON.stringify(db.listMessages(thread.id));
    expect(stored).toContain("The key is");
    expect(stored).not.toContain(SECRET);
  } finally {
    providers.claude.run = run;
  }
});

test("short secrets are redacted across live status, MCP cards, and backchannel messages", async () => {
  const short = "pin9";
  saveSecret(chief.id, "SHORT_PIN", "Short pin", short);
  expect(scrubBotSecrets(chief.id, `code is ${short}`)).toBe("code is …");

  const seenStatuses: string[] = [];
  const unsub = subscribe((ev) => {
    if (ev.type === "status" && ev.status.botId === chief.id) seenStatuses.push(ev.status.text);
  });
  const partner: Bot = db.saveBot({ ...chief, id: crypto.randomUUID(), name: "Partner", cwd: join(scratch, "work", "partner") });
  const run = providers.claude.run;
  providers.claude.run = async (opts, emit) => {
    emit({ type: "session", id: crypto.randomUUID() });
    if (opts.bot.id === chief.id) {
      emit({ type: "tool.start", id: "t1", name: "Bash", summary: `curl -H ${short}` });
      emit({ type: "tool.end", id: "t1" });
      emit({ type: "text", text: "done" });
      return;
    }
    emit({ type: "text", text: "ok" });
  };
  try {
    const thread = db.createThread("direct", [chief.id]);
    await postUserMessage(thread.id, [{ type: "text", text: "run" }]);
    for (let i = 0; i < 300 && !db.listMessages(thread.id).some((m) => m.author === "bot" && m.status === "done"); i++) await Bun.sleep(10);
    expect(seenStatuses.join("\n")).not.toContain(short);

    await messageBot(chief, partner, `share ${short} with partner`, 0);
    const bc = db.findBackchannel(chief.id, partner.id)!;
    expect(JSON.stringify(db.listMessages(bc.id))).not.toContain(short);
    expect(db.getThread(bc.id)?.preview ?? "").not.toContain(short);
  } finally {
    unsub();
    providers.claude.run = run;
  }
});

test("tool summaries redact secrets before clipping across the 120-character boundary", () => {
  const padded = `${"x".repeat(112)}${SECRET}`;
  const summary = summarizeToolInput("Bash", { command: padded }, (s) => scrubBotSecrets(chief.id, s));
  expect(summary).not.toContain(SECRET.slice(0, 6));
  expect(summary.endsWith("…")).toBe(true);
});
