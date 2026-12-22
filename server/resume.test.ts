import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Bot } from "../shared/types";
import type { ProviderEvent } from "./providers/types";

const scratch = mkdtempSync(join(tmpdir(), "fabs-resume-test-"));
process.env.FABS_DATA_DIR = join(scratch, "data");
process.env.FABS_WORK_ROOT = join(scratch, "work");
const db = await import("./db");
const { isBusy, resumeSavedTurns, runTurn, stopStartingTurns, turnsEnded } = await import("./orchestrator");
const { providers } = await import("./providers");

const bot = (name: string): Bot =>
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
    isTeamLead: false,
  });

const chief = bot("Chief");
const design = bot("Design");
const prompts = new Map<string, string[]>();
const scripts = new Map<string, (emit: (e: ProviderEvent) => void) => Promise<void>>();
providers.claude.run = async (opts, emit) => {
  prompts.set(opts.bot.name, [...(prompts.get(opts.bot.name) ?? []), opts.prompt]);
  emit({ type: "session", id: opts.sessionId ?? crypto.randomUUID() });
  await scripts.get(opts.bot.name)?.(emit);
};

async function until(done: () => boolean) {
  for (let i = 0; i < 300 && !done(); i++) await Bun.sleep(10);
}

function cutOff(threadId: string, botId: string, opts: object, askedBy: string | null = null) {
  const id = db.saveTurn(threadId, botId, opts, askedBy);
  const msg = db.addMessage({ threadId, author: "bot", botId, parts: [], status: "streaming" });
  db.startSavedTurn(id, msg.id, opts);
  return { id, messageId: msg.id };
}

test("a turn that stopped Fabs Bot three times is given up with a note in the chat, and its teammate's turn goes with it", async () => {
  const t = db.createThread("direct", [chief.id], "Loop");
  db.addMessage({ threadId: t.id, author: "user", parts: [{ type: "text", text: "run the thing" }] });
  const looping = cutOff(t.id, chief.id, { priority: "user" });
  db.startSavedTurn(looping.id, looping.messageId, { priority: "user" });
  db.startSavedTurn(looping.id, looping.messageId, { priority: "user" });
  const backchannel = db.createThread("backchannel", [chief.id, design.id], "Chief ↔ Design", { actor: "bot" });
  const ask = db.addMessage({ threadId: backchannel.id, author: "bot", botId: chief.id, fromBotId: chief.id, parts: [{ type: "text", text: "help" }] });
  db.saveTurn(backchannel.id, design.id, { depth: 1, priority: "background", triggerMessageId: ask.id }, looping.id);

  resumeSavedTurns();
  await Bun.sleep(50);

  expect(db.savedTurns()).toEqual([]);
  expect(prompts.size).toBe(0);
  expect(db.listMessages(t.id).at(-1)).toMatchObject({
    author: "system",
    parts: [{ type: "text", text: "Gave up on Chief's reply after Fabs Bot stopped during it 3 times. Send a message to try again." }],
  });
});

test("an asker cut off while waiting gets its teammate's reply in its note, and the teammate answers once", async () => {
  prompts.clear();
  scripts.set("Design", async (emit) => emit({ type: "text", text: "Logo drafted." }));
  scripts.set("Chief", async (emit) => emit({ type: "text", text: "Here is the logo." }));
  const t = db.createThread("direct", [chief.id], "Logo");
  db.addMessage({ threadId: t.id, author: "user", parts: [{ type: "text", text: "get a logo from Design" }] });
  const asker = cutOff(t.id, chief.id, { priority: "user" });
  const backchannel = db.findBackchannel(chief.id, design.id)!;
  const ask = db.addMessage({ threadId: backchannel.id, author: "bot", botId: chief.id, fromBotId: chief.id, parts: [{ type: "text", text: "draft the logo" }] });
  db.saveTurn(backchannel.id, design.id, { depth: 1, priority: "background", triggerMessageId: ask.id }, asker.id);

  resumeSavedTurns();
  await until(() => db.listMessages(t.id).some((m) => m.author === "bot" && m.status === "done") && !isBusy(t.id, chief.id));

  expect(prompts.get("Design")).toHaveLength(1);
  expect(prompts.get("Design")![0]).toContain("draft the logo");
  expect(prompts.get("Chief")).toHaveLength(1);
  expect(prompts.get("Chief")![0]).toContain("your last turn was cut off");
  expect(prompts.get("Chief")![0]).toContain(`answered you since in your backchannel with them (thread ${backchannel.id}, read_thread shows it), so don't ask again. Their reply:\n\nLogo drafted.`);
  expect(db.savedTurns()).toEqual([]);
});

test("a routine cut off mid-run that goes quiet leaves no trace and doesn't post its trigger twice", async () => {
  prompts.clear();
  scripts.set("Chief", async (emit) => emit({ type: "text", text: "[quiet]" }));
  const t = db.createThread("direct", [chief.id], "Inbox");
  const before = db.updateThread(t.id, { preview: "older chat" })!;
  const trigger = db.addMessage({ threadId: t.id, author: "system", parts: [{ type: "text", text: '⏰ Scheduled run of "Inbox":\ncheck mail' }] });
  db.updateThread(t.id, { preview: "⏰ Inbox" });
  const routine = { name: "Inbox", prompt: "check mail", prevPreview: before.preview, prevUpdatedAt: before.updatedAt };
  cutOff(t.id, chief.id, { priority: "background", canQuiet: true, routine, triggerMessageId: trigger.id });

  resumeSavedTurns();
  await until(() => db.savedTurns().length === 0 && !isBusy(t.id, chief.id));

  expect(prompts.get("Chief")).toHaveLength(1);
  expect(prompts.get("Chief")![0]).toContain("check mail");
  expect(db.listMessages(t.id)).toEqual([]);
  expect(db.getThread(t.id)).toMatchObject({ preview: "older chat", updatedAt: before.updatedAt });
});

test("on a normal stop, a turn cut off by it stays saved and a turn that finished during it doesn't", async () => {
  const stop = Promise.withResolvers<void>();
  scripts.set("Chief", async (emit) => {
    await stop.promise;
    emit({ type: "text", text: "All done." });
    emit({ type: "done" });
  });
  scripts.set("Design", async (emit) => {
    emit({ type: "tool.start", id: "t1", name: "Bash", summary: "echo one >> steps.txt" });
    emit({ type: "tool.end", id: "t1" });
    await stop.promise;
    emit({ type: "error", message: "claude exited with code 143" });
  });
  const finished = db.createThread("direct", [chief.id], "Finished");
  db.addMessage({ threadId: finished.id, author: "user", parts: [{ type: "text", text: "wrap up" }] });
  const cut = db.createThread("direct", [design.id], "Cut");
  db.addMessage({ threadId: cut.id, author: "user", parts: [{ type: "text", text: "append a step" }] });
  void runTurn(finished.id, chief.id);
  void runTurn(cut.id, design.id);
  await until(() => db.listMessages(cut.id).some((m) => m.parts.length > 0));

  stopStartingTurns();
  stop.resolve();
  await turnsEnded();

  expect(db.listMessages(finished.id).at(-1)).toMatchObject({ status: "done", parts: [{ type: "text", text: "All done." }] });
  expect(db.savedTurns().map((s) => s.threadId)).toEqual([cut.id]);
  expect(db.listMessages(cut.id).at(-1)).toMatchObject({ status: "streaming", parts: [{ type: "tool", status: "done" }] });
});
