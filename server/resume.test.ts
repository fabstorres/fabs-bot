import { afterAll, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Bot, MessagePart } from "../shared/types";
import type { ProviderEvent } from "./providers/types";

const scratch = mkdtempSync(join(tmpdir(), "fabs-resume-test-"));
process.env.FABS_DATA_DIR = join(scratch, "data");
process.env.FABS_WORK_ROOT = join(scratch, "work");
const db = await import("./db");
const { isBusy, removeBot, resumeSavedTurns, runTurn, stopTurns } = await import("./orchestrator");
const { providers } = await import("./providers");
const { getStatus, subscribe } = await import("./bus");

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

const planner = bot("Planner");
const drafter = bot("Drafter");
const prompts = new Map<string, string[]>();
const scripts = new Map<string, (emit: (e: ProviderEvent) => void, signal: AbortSignal) => Promise<void>>();
const realRun = providers.claude.run;
afterAll(() => {
  providers.claude.run = realRun;
});
providers.claude.run = async (opts, emit) => {
  prompts.set(opts.bot.name, [...(prompts.get(opts.bot.name) ?? []), opts.prompt]);
  emit({ type: "session", id: opts.sessionId ?? crypto.randomUUID() });
  await scripts.get(opts.bot.name)?.(emit, opts.signal);
};
const reply = (text: string) => async (emit: (e: ProviderEvent) => void) => emit({ type: "text", text });
const untilStopped = (_emit: unknown, signal: AbortSignal) => new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));

async function until(done: () => boolean) {
  for (let i = 0; i < 300 && !done(); i++) await Bun.sleep(10);
}

function cutOff(threadId: string, botId: string, opts: object, { askedBy = null as string | null, times = 1 } = {}) {
  const id = db.saveTurn(threadId, botId, opts, askedBy);
  const messageIds: string[] = [];
  for (let i = 0; i < times; i++) {
    messageIds.push(db.addMessage({ threadId, author: "bot", botId, parts: [], status: "streaming" }).id);
    db.startSavedTurn(id, messageIds, opts);
  }
  return id;
}

function asking(text: string) {
  const t = db.createThread("direct", [planner.id], text);
  db.addMessage({ threadId: t.id, author: "user", parts: [{ type: "text", text }] });
  const asker = cutOff(t.id, planner.id, { priority: "user" });
  const backchannel = db.findBackchannel(planner.id, drafter.id) ?? db.createThread("backchannel", [planner.id, drafter.id], "Planner ↔ Drafter", { actor: "bot" });
  const ask = db.addMessage({ threadId: backchannel.id, author: "bot", botId: planner.id, fromBotId: planner.id, parts: [{ type: "text", text }] });
  return { t, asker, backchannel, helperOpts: { depth: 1, priority: "background", triggerMessageId: ask.id } };
}

test("a turn that stopped Fabs Bot three times is given up with a note in the chat, and its teammate's turn goes with it", async () => {
  prompts.clear();
  const { t, asker, backchannel, helperOpts } = asking("run the thing");
  db.startSavedTurn(asker, [], { priority: "user" });
  db.startSavedTurn(asker, [], { priority: "user" });
  const helper = cutOff(backchannel.id, drafter.id, helperOpts, { askedBy: asker, times: 3 });

  resumeSavedTurns();
  await Bun.sleep(50);

  expect(db.savedTurn(asker)).toBeNull();
  expect(db.savedTurn(helper)).toBeNull();
  expect(prompts.size).toBe(0);
  expect(db.listMessages(t.id).at(-1)).toMatchObject({
    author: "system",
    parts: [{ type: "text", text: "Gave up on Planner's reply after Fabs Bot stopped during it 3 times. Send a message to try again." }],
  });
  expect(db.listMessages(backchannel.id).filter((m) => m.author === "system")).toEqual([]);
});

test("an asker cut off while waiting gets its teammate's reply in its note, and the teammate answers once", async () => {
  prompts.clear();
  scripts.set("Drafter", reply("Logo drafted."));
  scripts.set("Planner", reply("Here is the logo."));
  const { t, asker, backchannel, helperOpts } = asking("draft the logo");
  db.saveTurn(backchannel.id, drafter.id, helperOpts, asker);

  resumeSavedTurns();
  await until(() => !db.savedTurn(asker) && !isBusy(t.id, planner.id));

  expect(prompts.get("Drafter")).toHaveLength(1);
  expect(prompts.get("Drafter")![0]).toContain("draft the logo");
  expect(prompts.get("Planner")).toHaveLength(1);
  expect(prompts.get("Planner")![0]).toContain("your last turn was cut off");
  expect(prompts.get("Planner")![0]).toContain(
    `Drafter answered you in your backchannel with Drafter (thread ${backchannel.id}, read_thread shows it), so don't ask again. Their reply:\n\nLogo drafted.`,
  );
});

test("an asker whose teammate was given up on or stopped is told so instead of waiting for an answer", async () => {
  prompts.clear();
  scripts.set("Planner", reply("Sorry, that didn't finish."));
  scripts.set("Drafter", untilStopped);
  const crashing = asking("crash the helper");
  cutOff(crashing.backchannel.id, drafter.id, crashing.helperOpts, { askedBy: crashing.asker, times: 3 });

  resumeSavedTurns();
  await until(() => !db.savedTurn(crashing.asker) && !isBusy(crashing.t.id, planner.id));

  expect(prompts.get("Drafter")).toBeUndefined();
  expect(prompts.get("Planner")![0]).toContain("Fabs Bot gave up on Drafter's reply in your backchannel with Drafter");
  expect(prompts.get("Planner")![0]).toContain("Don't ask Drafter again");

  prompts.clear();
  const stopping = asking("stop the helper");
  db.saveTurn(stopping.backchannel.id, drafter.id, stopping.helperOpts, stopping.asker);
  resumeSavedTurns();
  await until(() => isBusy(stopping.backchannel.id, drafter.id) && !!prompts.get("Drafter"));
  stopTurns(stopping.backchannel.id);
  await until(() => !db.savedTurn(stopping.asker) && !isBusy(stopping.t.id, planner.id));

  expect(prompts.get("Planner")![0]).toContain("The user stopped Drafter before it answered you");
  expect(prompts.get("Planner")![0]).not.toContain("Their reply");
});

test("stopping an asker's chat while it waits for a teammate frees the chat at once", async () => {
  prompts.clear();
  scripts.set("Drafter", untilStopped);
  const { t, asker, backchannel, helperOpts } = asking("wait for the helper");
  db.saveTurn(backchannel.id, drafter.id, helperOpts, asker);

  resumeSavedTurns();
  await until(() => !!prompts.get("Drafter"));
  stopTurns(t.id);
  await until(() => !isBusy(t.id, planner.id));

  expect(isBusy(t.id, planner.id)).toBe(false);
  expect(prompts.get("Planner")).toBeUndefined();
  stopTurns(backchannel.id);
  await until(() => !isBusy(backchannel.id, drafter.id));
});

test("an asker's chat stopped before its turn starts waiting doesn't wait for the teammate at all", async () => {
  prompts.clear();
  scripts.set("Drafter", untilStopped);
  const { t, asker, backchannel, helperOpts } = asking("stop before waiting");
  db.saveTurn(backchannel.id, drafter.id, helperOpts, asker);

  resumeSavedTurns();
  stopTurns(t.id);
  await until(() => !isBusy(t.id, planner.id));

  expect(isBusy(t.id, planner.id)).toBe(false);
  expect(prompts.get("Planner")).toBeUndefined();
  stopTurns(backchannel.id);
  await until(() => !isBusy(backchannel.id, drafter.id));
});

test("deleting a teammate's backchannel while it works tells the asker and doesn't leave the teammate busy", async () => {
  prompts.clear();
  scripts.set("Planner", reply("Drafter's chat was deleted."));
  scripts.set("Drafter", async (emit, signal) => {
    emit({ type: "text", text: "Halfway" });
    await untilStopped(emit, signal);
    emit({ type: "text", text: " there" });
    await Bun.sleep(200);
  });
  const { t, asker, backchannel, helperOpts } = asking("delete the backchannel");
  db.saveTurn(backchannel.id, drafter.id, helperOpts, asker);

  resumeSavedTurns();
  await until(() => !!prompts.get("Drafter"));
  stopTurns(backchannel.id);
  db.deleteThread(backchannel.id);
  await until(() => !isBusy(backchannel.id, drafter.id) && !db.savedTurn(asker) && !isBusy(t.id, planner.id));

  expect(getStatus(drafter.id).state).not.toBe("thinking");
  expect(prompts.get("Planner")![0]).toContain("The user stopped Drafter before it answered you");
  expect(prompts.get("Planner")![0].match(/The user stopped Drafter/g)).toHaveLength(1);
});

test("deleting a teammate while it works tells the asker once, even when the teammate still answers", async () => {
  prompts.clear();
  const sketcher = bot("Sketcher");
  scripts.set("Planner", reply("Sketcher is gone."));
  scripts.set("Sketcher", async (emit) => {
    await until(() => !db.getBot(sketcher.id));
    emit({ type: "text", text: "Sketch done." });
  });
  const t = db.createThread("direct", [planner.id], "Sketch");
  db.addMessage({ threadId: t.id, author: "user", parts: [{ type: "text", text: "get a sketch" }] });
  const asker = cutOff(t.id, planner.id, { priority: "user" });
  const backchannel = db.createThread("backchannel", [planner.id, sketcher.id], "Planner ↔ Sketcher", { actor: "bot" });
  const ask = db.addMessage({ threadId: backchannel.id, author: "bot", botId: planner.id, fromBotId: planner.id, parts: [{ type: "text", text: "sketch it" }] });
  db.saveTurn(backchannel.id, sketcher.id, { depth: 1, priority: "background", triggerMessageId: ask.id }, asker);

  resumeSavedTurns();
  await until(() => !!prompts.get("Sketcher"));
  removeBot(sketcher.id);
  await until(() => !db.savedTurn(asker) && !isBusy(t.id, planner.id));

  const prompt = prompts.get("Planner")![0];
  expect(prompt).toContain("Sketcher didn't answer you: it or your backchannel with it was removed. Don't ask again.");
  expect(prompt.match(/didn't answer you/g)).toHaveLength(1);
  expect(prompt).not.toContain("answered you");
});

test("a routine cut off twice that goes quiet leaves no trace and doesn't post its trigger twice", async () => {
  prompts.clear();
  scripts.set("Planner", reply("[quiet]"));
  const t = db.createThread("direct", [planner.id], "Inbox");
  const before = db.updateThread(t.id, { preview: "older chat" })!;
  const trigger = db.addMessage({ threadId: t.id, author: "system", parts: [{ type: "text", text: '⏰ Scheduled run of "Inbox":\ncheck mail' }] });
  db.updateThread(t.id, { preview: "⏰ Inbox" });
  const routine = { name: "Inbox", prompt: "check mail", prevPreview: before.preview, prevUpdatedAt: before.updatedAt };
  const run = cutOff(t.id, planner.id, { priority: "background", canQuiet: true, routine, triggerMessageId: trigger.id }, { times: 2 });

  resumeSavedTurns();
  await until(() => !db.savedTurn(run) && !isBusy(t.id, planner.id));

  expect(prompts.get("Planner")).toHaveLength(1);
  expect(prompts.get("Planner")![0]).toContain("check mail");
  expect(db.listMessages(t.id)).toEqual([]);
  expect(db.getThread(t.id)).toMatchObject({ preview: "older chat", updatedAt: before.updatedAt });
});

test("a cut-off routine that goes quiet after newer messages leaves the newer preview alone", async () => {
  prompts.clear();
  scripts.set("Planner", reply("[quiet]"));
  const t = db.createThread("direct", [planner.id], "Digest");
  const before = db.updateThread(t.id, { preview: "older chat" })!;
  const trigger = db.addMessage({ threadId: t.id, author: "system", parts: [{ type: "text", text: '⏰ Scheduled run of "Digest":\nsum up' }] });
  const routine = { name: "Digest", prompt: "sum up", prevPreview: before.preview, prevUpdatedAt: before.updatedAt };
  const run = cutOff(t.id, planner.id, { priority: "background", canQuiet: true, routine, triggerMessageId: trigger.id });
  db.addMessage({ threadId: t.id, author: "user", parts: [{ type: "text", text: "Quick question" }] });
  db.addMessage({ threadId: t.id, author: "bot", botId: planner.id, parts: [{ type: "text", text: "Fresh answer" }] });
  const newer = db.updateThread(t.id, { preview: "Fresh answer" })!;

  resumeSavedTurns();
  await until(() => !db.savedTurn(run) && !isBusy(t.id, planner.id));

  expect(db.getThread(t.id)).toMatchObject({ preview: "Fresh answer", updatedAt: newer.updatedAt });
  expect(db.listMessages(t.id).map((m) => m.author)).toEqual(["user", "bot"]);
});

test("a group round goes on to the next bot when the bot whose turn it was is given up on", async () => {
  prompts.clear();
  scripts.set("Drafter", reply("I'll take it."));
  const t = db.createThread("group", [planner.id, drafter.id], "Round");
  const m = db.addMessage({ threadId: t.id, author: "user", parts: [{ type: "text", text: "anyone?" }] });
  cutOff(t.id, planner.id, { canPass: true, round: { afterSeq: m.seq, next: [drafter.id] } }, { times: 3 });

  resumeSavedTurns();
  await until(() => db.listMessages(t.id).some((r) => r.botId === drafter.id && r.status === "done") && !isBusy(t.id, drafter.id));

  expect(prompts.get("Planner")).toBeUndefined();
  expect(prompts.get("Drafter")).toHaveLength(1);
  expect(db.listMessages(t.id).at(-1)).toMatchObject({ botId: drafter.id, status: "done" });
});

test("a turn that may go quiet keeps its tool steps out of the chat while it runs and gets them back as error steps after a crash", async () => {
  scripts.set("Planner", async (emit, signal) => {
    emit({ type: "tool.start", id: "ask", name: "fabsbot · message_bot", summary: "Drafter: check the logs" });
    await untilStopped(emit, signal);
  });
  const t = db.createThread("direct", [planner.id], "Held back");
  db.addMessage({ threadId: t.id, author: "user", parts: [{ type: "text", text: "check the logs" }] });
  const published: MessagePart[] = [];
  const unsubscribe = subscribe((e) => {
    if (e.type === "message" && e.message.threadId === t.id && e.message.author === "bot") published.push(...e.message.parts);
  });
  const opts = { canQuiet: true };
  const id = db.saveTurn(t.id, planner.id, opts);
  void runTurn(t.id, planner.id, opts, { id });
  await until(() => !!db.savedTurn(id)?.held?.length);
  const reply = db.listMessages(t.id).find((m) => m.author === "bot")!;

  expect(reply.parts).toEqual([]);
  expect(published).toEqual([]);
  db.closeDanglingMessages();
  unsubscribe();
  expect(db.getMessage(reply.id)).toMatchObject({
    status: "error",
    parts: [{ type: "tool", name: "fabsbot · message_bot", status: "error" }, { type: "text", text: db.INTERRUPTED }],
  });

  stopTurns(t.id);
  await until(() => !isBusy(t.id, planner.id));
});

test("a turn cut off twice gets each try's held-back steps back on that try's own bubble", () => {
  const t = db.createThread("direct", [planner.id], "Cut off twice");
  const step = (summary: string): MessagePart => ({ type: "tool", id: summary, name: "Bash", summary, status: "running" });
  const id = cutOff(t.id, planner.id, { canQuiet: true });
  db.holdParts(id, [step("sleep 1")]);
  db.closeDanglingMessages();
  const second = db.addMessage({ threadId: t.id, author: "bot", botId: planner.id, parts: [], status: "streaming" });
  db.startSavedTurn(id, [...db.savedTurn(id)!.messageIds, second.id], { canQuiet: true });
  db.closeDanglingMessages();

  expect(db.listMessages(t.id).map((m) => m.parts.map((p) => (p.type === "tool" ? p.summary : p.type === "text" ? p.text : p.type)))).toEqual([
    ["sleep 1", db.INTERRUPTED],
    [db.INTERRUPTED],
  ]);
});

test("after a restart, a wait whose time passed while Fabs Bot was down steps around a later wait instead of keeping close to it", () => {
  for (const turn of db.savedTurns()) db.forgetTurn(turn.id);
  const now = Date.now();
  const wait = (waiter: Bot, until: number) => {
    const t = db.createThread("direct", [waiter.id], `${waiter.name} waits`);
    const card = db.addMessage({ threadId: t.id, author: "bot", botId: waiter.id, parts: [{ type: "limit", until, auto: true }] });
    return { threadId: t.id, id: db.saveTurn(t.id, waiter.id, { wait: { resetsAt: until - 30_000, until, auto: true, messageId: card.id } }) };
  };
  const passed = wait(planner, now - 1_000);
  const coming = wait(drafter, now + 20_000);
  const untilOf = (id: string) => (db.savedTurn(id)!.opts as { wait: { until: number } }).wait.until;

  resumeSavedTurns();

  expect(untilOf(coming.id)).toBe(now + 20_000);
  expect(untilOf(passed.id)).toBe(now + 50_000);
  stopTurns(passed.threadId);
  stopTurns(coming.threadId);
});
