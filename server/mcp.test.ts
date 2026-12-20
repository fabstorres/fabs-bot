import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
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
const { handleMcp } = await import("./mcp");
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

async function call(caller: Bot, name: string, args: Record<string, unknown>, thread = db.createThread("direct", [caller.id])) {
  const parts: MessagePart[] = [];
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
  const req = new Request("http://test/mcp", {
    method: "POST",
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const res = (await (await handleMcp(req, token)).json()) as { result: { isError?: boolean; content: { text: string }[] } };
  turnsByToken.delete(token);
  return { result: res.result, parts };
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

test.skipIf(!screen.findChromium() || computer.computerSupport() !== "ready")(
  "a bot has one of its screen and computer open: the computer closes the screen unless the user has it, and screen_open waits for computer_close",
  async () => {
    const caller = bot("Switcher");
    const page = join(scratch, "page.html");
    writeFileSync(page, "<title>Page</title><h1>Page</h1>");
    expect((await call(caller, "screen_open", { url: `file://${page}` })).result.isError).toBeFalsy();
    const viewer = { botId: caller.id, ready: true, pending: null, send() {} };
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
