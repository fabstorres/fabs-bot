import { afterAll, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mentionOf } from "../shared/mentions";
import type { Message, MessagePart } from "../shared/types";
import type { ProviderEvent } from "./providers/types";

const scratch = mkdtempSync(join(tmpdir(), "fabs-members-test-"));
process.env.FABS_DATA_DIR = join(scratch, "data");
process.env.FABS_WORK_ROOT = join(scratch, "work");
const db = await import("./db");
const { bringInBot, isBusy, isRetired, postUserMessage, removeFromGroup, resumeSavedTurns, runTurn, setBatchWindow } = await import("./orchestrator");
const { library } = await import("./library");
const { fireRoutine } = await import("./scheduler");
const { providers } = await import("./providers");
const { getStatus } = await import("./bus");

setBatchWindow(20);

type Emit = (e: ProviderEvent) => void;
type Turn = { prompt: string; sessionId: string | null; signal: AbortSignal };
const turns = new Map<string, Turn[]>();
const scripts = new Map<string, (emit: Emit, turn: Turn, call: number) => Promise<void> | void>();
const realRun = providers.claude.run;
afterAll(() => {
  providers.claude.run = realRun;
});
providers.claude.run = async ({ bot: { name }, prompt, sessionId, signal }, emit) => {
  const turn = { prompt, sessionId, signal };
  turns.set(name, [...(turns.get(name) ?? []), turn]);
  emit({ type: "session", id: sessionId ?? `${name}-${turns.get(name)!.length}` });
  await scripts.get(name)?.(emit, turn, turns.get(name)!.length);
};

const bot = (name: string, script?: (emit: Emit, turn: Turn, call: number) => Promise<void> | void) => {
  if (script) scripts.set(name, script);
  return db.saveBot({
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
};

const says = (text: string) => (emit: Emit) => emit({ type: "text", text });
const text = (value: string): MessagePart[] => [{ type: "text", text: value }];
const calls = (name: string) => turns.get(name)?.length ?? 0;
const group = (...members: { id: string }[]) => db.createThread("group", members.map((m) => m.id), "Launch");
const lines = (threadId: string) => db.listMessages(threadId).map((m) => m.parts.map((p) => (p.type === "text" ? p.text : p.type)).join(" "));

async function until(done: () => boolean) {
  for (let i = 0; i < 300 && !done(); i++) await Bun.sleep(10);
  expect(done()).toBe(true);
}

test("a round goes on past bots that were removed while they worked or before their turn, also after a restart", async () => {
  const stopped = async (emit: Emit, { signal }: Turn) => {
    await new Promise((resolve) => signal.addEventListener("abort", resolve));
    emit({ type: "error", message: "Stopped." });
  };
  const [working, next, last] = [bot("Working", stopped), bot("Next"), bot("Last", says("Here."))];
  const thread = group(working, next, last);
  await postUserMessage(thread.id, text("roll call"));
  await until(() => calls("Working") === 1);
  removeFromGroup(thread.id, next.id);
  removeFromGroup(thread.id, working.id);
  await until(() => lines(thread.id).includes("Here."));

  expect(calls("Next")).toBe(0);
  expect(lines(thread.id)).toEqual(["roll call", "Stopped.", "Next left the chat", "Working left the chat", "Here."]);
  expect(db.getThread(thread.id)!.memberIds).toEqual([last.id]);
  expect(getStatus(working.id).state).not.toBe("error");

  const asked = db.addMessage({ threadId: thread.id, author: "user", parts: text("again") });
  await until(() => !isBusy(thread.id, last.id));
  db.saveTurn(thread.id, last.id, { canPass: true, round: { afterSeq: asked.seq, next: [next.id] } });
  resumeSavedTurns();
  await until(() => calls("Last") === 2 && !isBusy(thread.id, last.id));
  expect(calls("Next")).toBe(0);
});

test("a bot removed and added again during a round has lost its place in it, also in the saved one", async () => {
  const finish = Promise.withResolvers<void>();
  const slow = bot("Slow", async (emit, _turn, call) => {
    if (call === 1) await finish.promise;
    emit({ type: "text", text: "Slow is here." });
  });
  const [back, after] = [bot("Back", says("Back is here.")), bot("After", says("After is here."))];
  const thread = group(slow, back, after);
  await postUserMessage(thread.id, text("roll call"));
  await until(() => calls("Slow") === 1);
  removeFromGroup(thread.id, back.id);
  bringInBot(thread.id, back.id);
  expect(db.savedTurns().filter((t) => t.threadId === thread.id).map((t) => t.opts)).toMatchObject([{ round: { next: [after.id] } }]);
  finish.resolve();
  await until(() => lines(thread.id).includes("After is here."));
  await postUserMessage(thread.id, text("again"));
  await until(() => calls("Back") === 1);

  expect(lines(thread.id)).toEqual(["roll call", "Slow is here.", "Back left the chat", "After is here.", "again", "Slow is here.", "After is here.", "Back is here."]);
});

test("a turn that waits for a teammate after a restart is dropped when its bot leaves, even if the bot is back before it starts", async () => {
  const answer = Promise.withResolvers<void>();
  const [asker, helper] = [bot("Resumed"), bot("Helper", () => answer.promise)];
  const [thread, backchannel] = [group(asker, bot("Company")), db.createThread("backchannel", [asker.id, helper.id], "")];
  const cutOff = db.addMessage({ threadId: thread.id, author: "bot", botId: asker.id, parts: text("Asking Helper."), status: "error" });
  db.addMessage({ threadId: thread.id, author: "user", parts: text("and?") });
  const question = db.addMessage({ threadId: backchannel.id, author: "bot", botId: asker.id, fromBotId: asker.id, parts: text("Ready?") });
  const turn = db.saveTurn(thread.id, asker.id, { priority: "user" });
  db.startSavedTurn(turn, [cutOff.id], { priority: "user" });
  db.saveTurn(backchannel.id, helper.id, { depth: 1, triggerMessageId: question.id }, turn);
  resumeSavedTurns();
  await until(() => calls("Helper") === 1);
  removeFromGroup(thread.id, asker.id);
  bringInBot(thread.id, asker.id);
  answer.resolve();
  await until(() => !isBusy(thread.id, asker.id));

  expect(calls("Resumed")).toBe(0);
});

test("a bot added again while its old turn is still winding down starts fresh and last in line", async () => {
  const wound = Promise.withResolvers<void>();
  const returning = bot("Returning", async (emit, _turn, call) => {
    if (call > 1) return emit({ type: "text", text: "Back." });
    await wound.promise;
    emit({ type: "session", id: "late-session" });
  });
  const [first, second] = [bot("First"), bot("Second")];
  const thread = group(returning, first, second);
  await postUserMessage(thread.id, text(`${mentionOf(returning)} hello`));
  await until(() => calls("Returning") === 1);
  removeFromGroup(thread.id, returning.id);
  bringInBot(thread.id, returning.id);
  await postUserMessage(thread.id, text(`${mentionOf(returning)} welcome back`));
  wound.resolve();
  await until(() => lines(thread.id).includes("Back."));

  expect(turns.get("Returning")![1]!.sessionId).toBeNull();
  expect(turns.get("Returning")![1]!.prompt).toContain("Thread so far");
  expect(db.getThread(thread.id)!.memberIds).toEqual([first.id, second.id, returning.id]);
});

test("cards of a removed bot are settled, also one it opens while its turn is being stopped", async () => {
  const { turnsByToken } = await import("./orchestrator");
  const question: MessagePart = { type: "question", question: "Tone?", options: ["Calm", "Bold"] };
  const asker = bot("Asker", async (_emit, { signal }) => {
    const turn = [...turnsByToken.values()].find((t) => t.botId === asker.id)!;
    await new Promise((resolve) => signal.addEventListener("abort", resolve));
    await Bun.sleep(10);
    turn.addPart({ ...question });
  });
  const other = bot("Other");
  const thread = group(asker, other);
  const secret: MessagePart = { type: "secret", requestId: "r1", botId: asker.id, name: "Key", envKey: "KEY", description: "", status: "pending" };
  const open = db.addMessage({ threadId: thread.id, author: "bot", botId: asker.id, parts: [{ ...question }, secret, { type: "screen", botId: asker.id, reason: "Sign in" }] });
  const others = db.addMessage({ threadId: thread.id, author: "bot", botId: other.id, parts: [{ ...question }] });
  void runTurn(thread.id, asker.id, { triggerMessageId: others.id });
  await until(() => calls("Asker") === 1);
  removeFromGroup(thread.id, asker.id);
  await until(() => !isBusy(thread.id, asker.id));

  expect(db.getMessage(open.id)!.parts).toMatchObject([{ answered: -1 }, { status: "cancelled" }, { outcome: "closed" }]);
  expect(db.listMessages(thread.id).findLast((m) => m.botId === asker.id)!.parts).toMatchObject([{ answered: -1 }]);
  expect(getStatus(asker.id).state).not.toBe("blocked");
  expect(db.getMessage(others.id)!.parts).toEqual([question]);
});

test("an app request of a bot that left can't be used anymore, not even after the bot came back", async () => {
  const asker = bot("App asker");
  const thread = group(asker, bot("Company"));
  const request: MessagePart = { type: "connector", botId: asker.id, preset: "github", name: "GitHub" };
  const post = (parts: MessagePart[]) => db.addMessage({ threadId: thread.id, author: "bot", botId: asker.id, parts }).id;
  const retired = (id: string) => {
    const m = db.getMessage(id)!;
    return m.parts.map((p) => p.type === "connector" && isRetired(m, p));
  };
  const movedOn = post([request]);
  await postUserMessage(thread.id, text(`${mentionOf(asker)} later`));
  await until(() => !isBusy(thread.id, asker.id));
  const waiting = post([request, { ...request, connected: true, connectorId: "c1" }]);
  expect([retired(movedOn), retired(waiting)]).toEqual([[false], [false, false]]);
  removeFromGroup(thread.id, asker.id);
  expect([retired(movedOn), retired(waiting)]).toEqual([[true], [true, true]]);
  bringInBot(thread.id, asker.id);
  expect([retired(movedOn), retired(waiting)]).toEqual([[true], [true, false]]);
});

test("a message for a bot that left isn't picked up by the bot that was working when it arrived", async () => {
  const finish = Promise.withResolvers<void>();
  const busy = bot("Busy", async (emit) => {
    await finish.promise;
    emit({ type: "text", text: "Done." });
  });
  const leaver = bot("Leaver");
  const thread = group(busy, leaver);
  await postUserMessage(thread.id, text(`${mentionOf(busy)} plan the launch`));
  await until(() => calls("Busy") === 1);
  await postUserMessage(thread.id, text(`${mentionOf(leaver)} draw the logo`));
  removeFromGroup(thread.id, leaver.id);
  finish.resolve();
  await until(() => lines(thread.id).includes("Done.") && !isBusy(thread.id, busy.id));

  expect([calls("Busy"), calls("Leaver")]).toEqual([1, 0]);
});

test("a wait for a usage limit ends when its bot is removed, and stays in the bot's other chats", () => {
  const waiter = bot("Waiter");
  const until = Date.now() + 60 * 60_000;
  const [here, there] = [group(waiter, bot("Company")), group(waiter, bot("Company"))].map((thread) => {
    const card = db.addMessage({ threadId: thread.id, author: "bot", botId: waiter.id, parts: [{ type: "limit", until, auto: true }] });
    const turn = db.saveTurn(thread.id, waiter.id, { wait: { resetsAt: until, until, auto: true, messageId: card.id } });
    return { thread, card, turn };
  });
  resumeSavedTurns();
  removeFromGroup(here!.thread.id, waiter.id);

  expect(db.getMessage(here!.card.id)!.parts).toMatchObject([{ type: "limit", ended: true }]);
  expect(db.savedTurn(here!.turn)).toBeNull();
  expect(db.getMessage(there!.card.id)!.parts).toMatchObject([{ type: "limit", ended: false }]);
  expect(db.savedTurn(there!.turn)).not.toBeNull();
  removeFromGroup(there!.thread.id, waiter.id);
});

test("a routine made in a group runs in the bot's 1:1 once the bot left the group", async () => {
  const keeper = bot("Keeper", says("Checked."));
  const thread = group(keeper, bot("Company"));
  const routine = db.saveRoutine({ id: crypto.randomUUID(), botId: keeper.id, name: "Check", cron: "0 8 * * *", prompt: "Check", threadId: thread.id, enabled: false });
  removeFromGroup(thread.id, keeper.id);
  await fireRoutine(routine.id);

  expect(lines(thread.id)).toEqual(["Keeper left the chat"]);
  const direct = db.listThreads().find((t) => t.kind === "direct" && t.memberIds[0] === keeper.id)!;
  expect(lines(direct.id).at(-1)).toBe("Checked.");
});

test("the library goes by when something was shared, and only the same content twice is one row", async () => {
  const maker = bot("Maker");
  const thread = group(maker);
  const [slow, quick] = [1, 2].map(() => db.addMessage({ threadId: thread.id, author: "bot", botId: maker.id, parts: [] }));
  const share = async (m: Message, name: string, content: string) => {
    const path = join(scratch, crypto.randomUUID());
    await Bun.write(path, content);
    const file = db.addFile({ thread_id: thread.id, bot_id: maker.id, path, name, size: content.length });
    db.updateMessage(m.id, [...db.getMessage(m.id)!.parts, { type: "file", fileId: file.id, name, size: file.size }]);
    return file.id;
  };
  await share(quick!, "plan.md", "one");
  const changed = await share(quick!, "plan.md", "two");
  const again = await share(quick!, "plan.md", "one");
  const late = await share(slow!, "notes.md", "one");
  const items = await library(thread.id);
  expect(items.map((item) => item.fileId)).toEqual([late, again, changed]);
  expect(items[0]).not.toHaveProperty("path");
});
