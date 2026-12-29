import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Bot, MessagePart } from "../shared/types";

const scratch = mkdtempSync(join(tmpdir(), "fabs-mcp-test-"));
process.env.FABS_DATA_DIR = join(scratch, "data");
process.env.FABS_WORK_ROOT = join(scratch, "work");
process.env.FABS_CHROMIUM_SANDBOX ??= "0";
const db = await import("./db");
const screen = await import("./screen");
const computer = await import("./computer");
const { decideApproval, handleMcp } = await import("./mcp");
const { describeToolUse } = await import("./providers/claude");
const { unwrapToolCall } = await import("./providers/spawn");
const { turnsByToken } = await import("./orchestrator");
const { getStatus, setStatus } = await import("./bus");

const bot = (name: string, isTeamLead = false): Bot =>
  db.saveBot({
    id: crypto.randomUUID(),
    name,
    label: "",
    role: "",
    instructions: "",
    shape: "blob",
    color: "#888888",
    provider: "claude",
    model: "claude-haiku-5-5",
    cwd: join(scratch, "work", name),
    autonomy: "full",
    connectorIds: [],
    isTeamLead,
  });

async function rpc(caller: Bot, method: string, params: Record<string, unknown>, thread = db.createThread("direct", [caller.id]), parts: MessagePart[] = []) {
  const token = crypto.randomUUID();
  turnsByToken.set(token, {
    token,
    turnId: crypto.randomUUID(),
    botId: caller.id,
    threadId: thread.id,
    depth: 0,
    hops: 0,
    signal: new AbortController().signal,
    messageId: "",
    editParts: (edit) => edit(parts),
    addPart: (part) => parts.push(part) - 1,
    updatePart: (i, part) => (parts[i] = part),
  });
  const req = new Request("http://test/mcp", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const res = (await (await handleMcp(req, token)).json()) as { result: any };
  turnsByToken.delete(token);
  return res.result;
}

async function call(caller: Bot, name: string, args: Record<string, unknown>, thread = db.createThread("direct", [caller.id])) {
  const parts: MessagePart[] = [];
  const result = (await rpc(caller, "tools/call", { name, arguments: args }, thread, parts)) as { isError?: boolean; content: { type: string; text: string }[] };
  return { result, parts };
}

const mockups = bot("Mockups");

test("set_status without usable text is an error and keeps the previous status", async () => {
  const caller = bot("Statusy");
  setStatus(caller.id, { state: "working", text: "Reading the calendar", threadId: null });
  for (const args of [{}, { text: null }, { text: {} }, { text: 42 }, { text: "   " }]) {
    const { result } = await call(caller, "set_status", args);
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain("Pass text as non-empty text.");
    expect(getStatus(caller.id).text).toBe("Reading the calendar");
  }
});

test("sibling tools reject missing or non-string required text instead of storing it", async () => {
  const caller = bot("Sibling");
  const cases: [string, Record<string, unknown>, string][] = [
    ["message_bot", { bot: mockups.name }, "message"],
    ["message_bot", { bot: {}, message: "Hi" }, "bot"],
    ["ask_user", { options: ["Yes", "No"] }, "question"],
    ["set_topic", { topic: null }, "topic"],
    ["notify_user", {}, "message"],
    ["notify_user", { message: "\uE200\uE201" }, "message"],
    ["schedule_routine", { name: "Daily", cron: "0 9 * * *" }, "prompt"],
    ["delete_routine", {}, "id"],
    ["share_file", { path: 7 }, "path"],
  ];
  for (const [name, args, key] of cases) {
    const { result, parts } = await call(caller, name, args);
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain(`Pass ${key} as non-empty text.`);
    expect(parts).toEqual([]);
  }
  expect(db.listRoutines(caller.id)).toEqual([]);
  const mixed = await call(caller, "ask_user", { question: "Pick one", options: ["Yes", null, {}, "  ", "No"] });
  expect(mixed.result.isError).toBeUndefined();
  expect(mixed.parts).toEqual([{ type: "question", question: "Pick one", options: ["Yes", "No"] }]);
});

test("ask_user adds one Something else row for allowOther, even when the bot already listed it", async () => {
  const caller = bot("Asker");
  const added = await call(caller, "ask_user", { question: "Topics?", options: ["Tech", "Sports"], multi: true, allowOther: true });
  expect(added.parts).toEqual([{ type: "question", question: "Topics?", options: ["Tech", "Sports", "Something else"], multi: true }]);
  const listed = await call(caller, "ask_user", { question: "Fruit?", options: ["Mango", "something else"], allowOther: true, multi: "yes" });
  expect(listed.parts).toEqual([{ type: "question", question: "Fruit?", options: ["Mango", "something else"] }]);
});

test("ask_user posts a list of questions as one set, or none of them when one is bad or there are too many", async () => {
  const caller = bot("Quizzer");
  const tone = { question: "Tone?", options: ["Calm", "Bold"] };
  const { parts } = await call(caller, "ask_user", { questions: [tone, { question: "Topics?", options: ["Tech", "Food"], multi: true, allowOther: true }] });
  const setId = parts[0]?.type === "question" ? parts[0].setId : undefined;
  expect(setId).toBeString();
  expect(parts).toEqual([
    { type: "question", ...tone, setId },
    { type: "question", question: "Topics?", options: ["Tech", "Food", "Something else"], multi: true, setId },
  ]);
  for (const questions of [[tone, { question: "Length?", options: ["Short"] }], [tone, null], Array(6).fill(tone)]) {
    const refused = await call(caller, "ask_user", { questions });
    expect(refused.result.isError).toBe(true);
    expect(refused.parts).toEqual([]);
  }
  expect((await call(caller, "ask_user", { questions: [tone] })).parts).toEqual([{ type: "question", ...tone }]);
});

test("a start_group without a kickoff is an error with no approval card and no group, even from the lead", async () => {
  for (const caller of [bot("Helper"), bot("Lead", true)]) {
    const groupsBefore = db.listThreads().filter((t) => t.kind === "group").length;
    const { result, parts } = await call(caller, "start_group", { bots: [mockups.name], title: "Launch plan" });
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain("Write a kickoff");
    expect(parts.filter((p) => p.type === "approval")).toEqual([]);
    expect(db.listThreads().filter((t) => t.kind === "group").length).toBe(groupsBefore);
  }
});

test("making a bot team lead hands the role over, and the database refuses a second lead", () => {
  const first = bot("First", true);
  const second = bot("Second", true);
  expect(db.listBots().filter((b) => b.isTeamLead).map((b) => b.id)).toEqual([second.id]);
  expect(db.getBot(first.id)!.isTeamLead).toBe(false);
  expect(() => db.db.query("UPDATE bots SET is_team_lead = 1 WHERE id = ?").run(first.id)).toThrow();
});

test("a send_webhook retry with a request id from another group is rejected before anything is sent", async () => {
  const sender = bot("Sender");
  const [first, second] = [0, 1].map(() => db.createThread("group", [sender.id, mockups.id]));
  for (const t of [first!, second!]) db.saveWebhook({ threadId: t.id, url: "http://127.0.0.1:9/unused", secret: "", header: "", encoding: "hex", prefix: "" });
  db.addMessage({ threadId: first!.id, author: "bot", botId: sender.id, parts: [{ type: "webhook", requestId: "fabs-from-first", state: "received", detail: "HTTP 202" }] });
  const { result, parts } = await call(sender, "send_webhook", { task: "Investigate", request_id: "fabs-from-first" }, second!);
  expect(result.isError).toBe(true);
  expect(result.content[0]!.text).toContain("isn't a request id this group sent");
  expect(parts).toEqual([]);
});

test("a webhook send still in flight when the server stops reads as stopped after a restart", () => {
  const sender = bot("Restarted");
  const group = db.createThread("group", [sender.id, mockups.id]);
  const m = db.addMessage({ threadId: group.id, author: "bot", botId: sender.id, status: "streaming", parts: [{ type: "webhook", requestId: "fabs-in-flight", state: "sending", detail: "" }] });
  db.closeDanglingMessages();
  expect(db.getMessage(m.id)!.parts).toEqual([{ type: "webhook", requestId: "fabs-in-flight", state: "failed", detail: "Stopped before the endpoint answered. It may still have arrived" }]);
});

test.skipIf(computer.computerSupport() !== "ready")("an ask bot's computer_open shows the whole command and runs nothing until the user allows it, also through tool_call", async () => {
  const caller = db.saveBot({ ...bot("Asks"), autonomy: "ask" });
  const ran = join(scratch, "ran");
  const command = `echo ${"a".repeat(400)}\ntouch ${ran}`;
  const parts: MessagePart[] = [];
  const params = { name: "tool_call", arguments: { name: "computer_open", arguments: { command } } };
  const answer = rpc(caller, "tools/call", params, undefined, parts);
  while (!parts.length) await Bun.sleep(5);
  const card = parts[0]!;
  expect(card).toMatchObject({ type: "approval", tool: "computer_open", summary: `Run on its computer: ${command}` });
  if (card.type === "approval") decideApproval(card.requestId, "deny");
  expect((await answer).content[0].text).toContain("Nothing was started");
  expect(existsSync(ran)).toBe(false);
  expect(computer.isComputerOpen(caller.id)).toBe(false);
});

test.skipIf(!screen.findChromium() || computer.computerSupport() !== "ready")(
  "a bot has one of its screen and computer open: the computer closes the screen unless the user has it, and screen_open waits for computer_close",
  async () => {
    const caller = bot("Switcher");
    const page = join(scratch, "page.html");
    writeFileSync(page, "<title>Page</title><h1>Page</h1>");
    expect((await call(caller, "screen_open", { url: `file://${page}` })).result.isError).toBeFalsy();
    const viewer = { botId: caller.id, deviceId: null, ready: true, pending: null, send() {} };
    screen.watchScreen(viewer);
    screen.viewerMessage(viewer, JSON.stringify({ type: "take" }));
    expect((await call(caller, "computer_open", { command: "true" })).result.isError).toBe(true);
    expect(screen.isOpen(caller.id)).toBe(true);
    expect(computer.isComputerOpen(caller.id)).toBe(false);
    screen.unwatchScreen(viewer);
    const opened = await call(caller, "computer_open", { command: "true" });
    expect(opened.result.content[0]!.text).toContain("browser screen was closed");
    expect(screen.isOpen(caller.id)).toBe(false);
    expect((await call(caller, "screen_open", { url: `file://${page}` })).result.isError).toBe(true);
    expect(screen.isOpen(caller.id)).toBe(false);
    await computer.closeComputer(caller.id);
  },
  60_000,
);

test.skipIf(!screen.findChromium() || computer.computerSupport() !== "ready")(
  "opening the screen and the computer at the same moment still leaves only one of them open",
  async () => {
    const caller = bot("Racer");
    const page = join(scratch, "race.html");
    writeFileSync(page, "<title>Race</title>");
    const url = `file://${page}`;
    await Promise.all([call(caller, "screen_open", { url }), call(caller, "computer_open", { command: "true" })]);
    expect(screen.isOpen(caller.id)).toBe(false);
    expect(computer.isComputerOpen(caller.id)).toBe(true);
    await computer.closeComputer(caller.id);

    await call(caller, "screen_open", { url });
    const [opened, refused] = await Promise.all([call(caller, "computer_open", { command: "true" }), call(caller, "screen_open", { url })]);
    expect(opened.result.isError).toBeFalsy();
    expect(refused.result.isError).toBe(true);
    expect(screen.isOpen(caller.id)).toBe(false);
    expect(computer.isComputerOpen(caller.id)).toBe(true);
    await computer.closeComputer(caller.id);
  },
  90_000,
);

test("request_connector posts no card for an app the bot already has, and an open card flags the thread only until it's connected", async () => {
  const browser = db.saveConnector({ id: crypto.randomUUID(), name: "Browser", preset: "playwright", kind: "stdio", command: "npx", args: [], env: {}, url: "", headers: {} });
  const caller = db.saveBot({ ...bot("Connector"), connectorIds: [browser.id] });
  const ready = await call(caller, "request_connector", { app: "playwright" });
  expect(ready.result.content[0]!.text).toContain("already connected");
  expect(ready.parts).toEqual([]);

  const unknown = await call(caller, "request_connector", { app: "Fax machine" });
  expect(unknown.result.isError).toBe(true);
  expect(unknown.result.content[0]!.text).toContain("gmail, gcal");

  const thread = db.createThread("direct", [caller.id]);
  const asked = await call(caller, "request_connector", { app: "gcal" }, thread);
  expect(asked.parts).toEqual([{ type: "connector", botId: caller.id, preset: "gcal", name: "Google Calendar" }]);
  const m = db.addMessage({ threadId: thread.id, author: "bot", botId: caller.id, parts: asked.parts });
  expect(db.getThread(thread.id)!.needsYou).toBe(true);
  db.updateMessage(m.id, [{ ...(asked.parts[0] as Extract<MessagePart, { type: "connector" }>), connected: true }]);
  expect(db.getThread(thread.id)!.needsYou).toBe(false);
});

test("tools/list offers only the core tools, plus approve for Claude bots that ask first", async () => {
  const names = async (b: Bot) => ((await rpc(b, "tools/list", {})).tools as { name: string }[]).map((t) => t.name);
  const core = ["set_status", "ask_user", "share_file", "message_bot", "tool_search", "tool_call"];
  expect(await names(bot("FullClaude"))).toEqual(core);
  expect(await names(db.saveBot({ ...bot("AskCodex"), provider: "codex", autonomy: "ask" }))).toEqual(core);
  expect(await names(db.saveBot({ ...bot("AskClaude"), autonomy: "ask" }))).toEqual([...core, "approve"]);
});

test("tool_search returns full schemas by keyword, lists the catalog for *, and never offers approve or an unavailable computer", async () => {
  const caller = bot("Searcher");
  const search = async (query: string) => (await call(caller, "tool_search", { query })).result.content[0]!.text;
  const found = (text: string) => JSON.parse(text.slice(text.indexOf("\n") + 1)) as { name: string; inputSchema: { required?: string[] } }[];

  const routines = found(await search("schedule a daily routine"));
  expect(routines[0]!.name).toBe("schedule_routine");
  expect(routines[0]!.inputSchema.required).toEqual(["name", "cron", "prompt"]);
  expect(found(await search("webhook")).map((t) => t.name).sort()).toEqual(["send_webhook", "setup_webhook"]);

  const ready = computer.computerSupport() === "ready";
  const catalog = await search("*");
  expect(catalog).toContain("Routines:\n- schedule_routine: ");
  expect(catalog.includes("computer_open")).toBe(ready);
  expect(await search("   ")).toBe(catalog);
  expect((await search("desktop")).includes("computer_open")).toBe(ready);
  for (const text of [catalog, await search("approve"), await search("tool_call")]) {
    expect(text).not.toContain('"approve"');
    expect(text).not.toContain("- approve");
    expect(text).not.toContain('"name":"tool_call"');
  }
  expect(await search("zzqx")).toContain("Categories: Team & threads, Routines");
});

test("tool_call runs a deferred tool and logs it under its real name, and refuses meta tools, bad arguments and unknown tools", async () => {
  const caller = bot("Dispatcher");
  const thread = db.createThread("direct", [caller.id]);
  const made = await call(caller, "tool_call", { name: "schedule_routine", arguments: { name: "Digest", cron: "0 9 * * *", prompt: "Summarize" } }, thread);
  expect(made.result.isError).toBeUndefined();
  expect(db.listRoutines(caller.id).map((r) => r.name)).toEqual(["Digest"]);
  const missing = await call(caller, "tool_call", { name: "schedule_routine", arguments: { name: "Digest" } }, thread);
  expect(missing.result.content[0]!.text).toContain("Pass cron as non-empty text.");
  expect(db.listEvents(thread.id, 0, 500).map((e: any) => [e.type, e.toolName, e.outcome])).toEqual([
    ["thread.create", null, null],
    ["tool.call", "schedule_routine", null],
    ["tool.result", "schedule_routine", "succeeded"],
    ["tool.call", "schedule_routine", null],
    ["tool.result", "schedule_routine", "rejected"],
  ]);

  const refusals: [Record<string, unknown>, string][] = [
    [{ name: "tool_call", arguments: { name: "list_bots" } }, "can't be called through tool_call"],
    [{ name: "tool_search" }, "can't be called through tool_call"],
    [{ name: "approve", arguments: { tool_name: "Bash", input: {} } }, "can't be called through tool_call"],
    [{ name: "list_bots", arguments: ["x"] }, "Pass arguments as an object"],
    [{ name: "list_bots", arguments: null }, "Pass arguments as an object"],
    [{ name: "list_bots", arguments: "{}" }, "Pass arguments as an object"],
    [{ name: "  " }, "Pass name"],
    [{ name: "fly_drone" }, 'No tool called "fly_drone"'],
  ];
  if (computer.computerSupport() !== "ready") refusals.push([{ name: "computer_screenshot" }, 'No tool called "computer_screenshot"']);
  for (const [args, message] of refusals) {
    const { result, parts } = await call(caller, "tool_call", args, thread);
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain(message);
    expect(parts).toEqual([]);
  }
  expect(db.listEvents(thread.id, 0, 500).filter((e: any) => e.type === "tool.result").at(-1)).toMatchObject({ toolName: "tool_call", outcome: "rejected" });
  expect((await call(caller, "tool_call", { name: "list_bots" }, thread)).result.isError).toBeUndefined();
});

test("tool_call keeps approval cards and screen errors of the tool it runs", async () => {
  const caller = bot("Grouper");
  const parts: MessagePart[] = [];
  const pending = rpc(caller, "tools/call", { name: "tool_call", arguments: { name: "start_group", arguments: { bots: [mockups.name], title: "Plan", kickoff: `@${mockups.name} owns it` } } }, undefined, parts);
  for (let i = 0; i < 100 && !parts.length; i++) await Bun.sleep(5);
  const card = parts[0] as Extract<MessagePart, { type: "approval" }>;
  expect([card.type, card.tool]).toEqual(["approval", "start_group"]);
  decideApproval(card.requestId, "deny");
  expect((await pending).content[0].text).toContain("The user declined");

  const closed = await call(caller, "tool_call", { name: "screen_hand_over", arguments: { reason: "Sign in" } });
  expect(closed.result.isError).toBe(true);
  expect(closed.result.content[0]!.text).toContain("Your screen has nothing open");
});

test.skipIf(!screen.findChromium())(
  "tool_call returns a tool's picture alongside its text",
  async () => {
    const caller = bot("Picturer");
    const page = join(scratch, "picture.html");
    writeFileSync(page, "<title>Picture</title><h1>Picture</h1>");
    expect((await call(caller, "tool_call", { name: "screen_open", arguments: { url: `file://${page}` } })).result.isError).toBeFalsy();
    const read = await call(caller, "tool_call", { name: "screen_read", arguments: { screenshot: true } });
    expect(read.result.content.map((c) => c.type)).toEqual(["text", "image"]);
    await call(caller, "screen_close", {});
  },
  60_000,
);

test("a tool_call step shows as the tool it runs, for Claude and Codex", () => {
  const input = { name: "schedule_routine", arguments: { name: "Morning digest", cron: "0 9 * * *", prompt: "Summarize" } };
  const shown = { name: "fabsbot · schedule_routine", summary: "routine: Morning digest" };
  expect(describeToolUse("mcp__fabsbot__tool_call", input)).toEqual(shown);
  expect(unwrapToolCall("fabsbot", "tool_call", input)).toEqual(shown);
  expect(unwrapToolCall("notion", "tool_call", input).name).toBe("notion · tool_call");
  expect(describeToolUse("mcp__fabsbot__tool_call", { arguments: {} }).name).toBe("fabsbot · tool_call");

  const secret = "sk-live-super-secret-value-987654321";
  const scrub = (s: string) => s.replaceAll(secret, "[redacted]");
  const leakedName = unwrapToolCall("fabsbot", "tool_call", { name: `${"a".repeat(60)}${secret}`, arguments: {} }, scrub);
  expect(leakedName.name).not.toContain("sk-live");
  expect(leakedName.name).toContain("[redacted]");

  const boundaryRoutine = unwrapToolCall(
    "fabsbot",
    "tool_call",
    { name: "schedule_routine", arguments: { name: `${"r".repeat(95)} ${secret}`, cron: "0 9 * * *", prompt: "p" } },
    scrub,
  );
  expect(boundaryRoutine.summary).not.toContain("sk-live");
  expect(boundaryRoutine.summary).toContain("[redacted]");
});
