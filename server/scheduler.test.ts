import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ServerEvent } from "../shared/types";

const scratch = mkdtempSync(join(tmpdir(), "fabs-scheduler-test-"));
process.env.FABS_DATA_DIR = join(scratch, "data");
process.env.FABS_WORK_ROOT = join(scratch, "work");
const db = await import("./db");
const { fireRoutine, reschedule, withNextRun } = await import("./scheduler");
const { providers } = await import("./providers");
const { subscribe } = await import("./bus");

const teammate = (name: string) =>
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
    cwd: join(scratch, "work", name.toLowerCase()),
    autonomy: "ask",
    connectorIds: [],
    isTeamLead: false,
  });
const bot = teammate("Chief");

test("toggling a routine keeps its schedule and last run, and only enabled ones get a next run", () => {
  const routine = db.saveRoutine({ id: crypto.randomUUID(), botId: bot.id, name: "Brief", cron: "0 8 * * *", prompt: "Brief me", threadId: null, enabled: true });
  db.markRoutineRun(routine.id, "thread-1");
  reschedule();
  expect(withNextRun(db.getRoutine(routine.id)!).nextRunAt).not.toBeNull();

  const paused = db.setRoutineEnabled(routine.id, false)!;
  reschedule();
  expect(withNextRun(paused).nextRunAt).toBeNull();
  expect(paused).toMatchObject({ cron: "0 8 * * *", prompt: "Brief me", threadId: "thread-1" });
  expect(paused.lastRunAt).not.toBeNull();

  db.setRoutineEnabled(routine.id, true);
  reschedule();
  expect(withNextRun(db.getRoutine(routine.id)!).nextRunAt).not.toBeNull();
  db.deleteRoutine(routine.id);
  reschedule();
});

test("toggling an unknown routine returns null", () => {
  expect(db.setRoutineEnabled("missing", true)).toBeNull();
});

test("a quiet routine run leaves no trace in the chat, and the next run in that thread still reaches the bot", async () => {
  const thread = db.createThread("direct", [bot.id]);
  db.addMessage({ threadId: thread.id, author: "user", parts: [{ type: "text", text: "Watch the builds" }] });
  db.updateThread(thread.id, { preview: "Watch the builds", updatedAt: 1_700_000_000_000 });
  let chunks = ["[qu", "iet]"];
  const prompts: string[] = [];
  providers.claude.run = async ({ prompt }, emit) => {
    prompts.push(prompt);
    emit({ type: "session", id: "routine-session" });
    for (const text of chunks) {
      emit({ type: "text", text });
      await Bun.sleep(200);
    }
  };
  const quiet = db.saveRoutine({ id: crypto.randomUUID(), botId: bot.id, name: "Builds", cron: "0 8 * * *", prompt: "Check the builds", threadId: thread.id, enabled: false });
  const shown: string[] = [];
  const deleted: string[] = [];
  const stop = subscribe((e: ServerEvent) => {
    if (e.type === "message" && e.message.author === "bot") shown.push(JSON.stringify(e.message.parts));
    if (e.type === "message.deleted") deleted.push(e.messageId);
  });
  await fireRoutine(quiet.id);
  stop();

  expect(shown.filter((parts) => parts.includes("qu"))).toEqual([]);
  expect(deleted).toHaveLength(2);
  expect(db.listMessages(thread.id).map((m) => m.author)).toEqual(["user"]);
  expect(db.getThread(thread.id)).toMatchObject({ preview: "Watch the builds", unread: 0, updatedAt: 1_700_000_000_000 });
  expect(db.getRoutine(quiet.id)!.lastRunAt).not.toBeNull();
  expect(db.listEvents(thread.id, 0, 500).filter((e: any) => e.type === "routine.quiet").map((e: any) => [e.actor, e.outcome])).toEqual([["scheduler", "succeeded"]]);

  let injected = false;
  providers.claude.run = async ({ prompt }, emit) => {
    prompts.push(prompt);
    emit({ type: "session", id: "routine-session" });
    if (!injected) {
      injected = true;
      db.addMessage({ threadId: thread.id, author: "user", parts: [{ type: "text", text: "Newer question" }] });
      db.updateThread(thread.id, { preview: "Newer question" });
      emit({ type: "text", text: "[quiet]" });
      return;
    }
    emit({ type: "text", text: "Answered newer question." });
  };
  await fireRoutine(quiet.id);
  expect(db.getThread(thread.id)!.preview).not.toBe("Watch the builds");
  expect(db.listMessages(thread.id).map((m) => m.author)).toContain("user");

  providers.claude.run = async ({ prompt }, emit) => {
    prompts.push(prompt);
    emit({ type: "session", id: "routine-session" });
    for (const text of chunks) {
      emit({ type: "text", text });
      await Bun.sleep(200);
    }
  };
  chunks = ["Two builds are failing on main."];
  const noisy = db.saveRoutine({ id: crypto.randomUUID(), botId: bot.id, name: "Failures", cron: "0 9 * * *", prompt: "Check for failures", threadId: thread.id, enabled: false });
  await fireRoutine(noisy.id);

  expect(prompts.at(-1)).toContain("Check for failures");
  expect(db.listMessages(thread.id).at(-1)?.author).toBe("bot");
  expect(db.getThread(thread.id)).toMatchObject({ preview: "Two builds are failing on main." });
  expect(db.getThread(thread.id)!.unread).toBeGreaterThanOrEqual(1);
});

test("queued and overlapping quiet routines keep the completed reply and original sidebar state", async () => {
  const { postUserMessage, isBusy } = await import("./orchestrator");
  const thread = db.createThread("direct", [bot.id]);
  let releaseReply!: () => void;
  const replyGate = new Promise<void>((r) => (releaseReply = r));
  let startedRegular!: () => void;
  const regularStarted = new Promise<void>((r) => (startedRegular = r));
  let call = 0;
  providers.claude.run = async (_o, emit) => {
    call += 1;
    emit({ type: "session", id: "overlap-session" });
    if (call === 1) {
      startedRegular();
      await replyGate;
      emit({ type: "text", text: "Completed answer" });
      return;
    }
    await Bun.sleep(40);
    emit({ type: "text", text: "[quiet]" });
  };

  const rA = db.saveRoutine({ id: crypto.randomUUID(), botId: bot.id, name: "A", cron: "0 8 * * *", prompt: "Check A", threadId: thread.id, enabled: false });
  const rB = db.saveRoutine({ id: crypto.randomUUID(), botId: bot.id, name: "B", cron: "0 8 * * *", prompt: "Check B", threadId: thread.id, enabled: false });

  await postUserMessage(thread.id, [{ type: "text", text: "Original question" }]);
  await regularStarted;
  const pA = fireRoutine(rA.id);
  const pB = fireRoutine(rB.id);
  releaseReply();
  await Promise.all([pA, pB]);
  for (let i = 0; i < 100 && isBusy(thread.id, bot.id); i++) await Bun.sleep(10);

  expect(db.listMessages(thread.id).map((m) => m.author)).toEqual(["user", "bot"]);
  expect(db.getThread(thread.id)!.preview).toBe("Completed answer");

  const stableUpdatedAt = db.getThread(thread.id)!.updatedAt;
  await Promise.all([fireRoutine(rA.id), fireRoutine(rB.id)]);
  expect(db.listMessages(thread.id).map((m) => m.author)).toEqual(["user", "bot"]);
  expect(db.getThread(thread.id)).toMatchObject({ preview: "Completed answer", updatedAt: stableUpdatedAt });
});

test("a quiet routine firing during the user batching window flushes the user turn first", async () => {
  const { postUserMessage, isBusy } = await import("./orchestrator");
  const thread = db.createThread("direct", [bot.id]);
  const prompts: string[] = [];
  providers.claude.run = async ({ prompt }, emit) => {
    prompts.push(prompt);
    emit({ type: "session", id: "batch-routine-session" });
    if (prompt.includes("Scheduled run")) emit({ type: "text", text: "[quiet]" });
    else emit({ type: "text", text: "Answered your question." });
  };
  const routine = db.saveRoutine({
    id: crypto.randomUUID(),
    botId: bot.id,
    name: "Watch",
    cron: "0 8 * * *",
    prompt: "Check quietly",
    threadId: thread.id,
    enabled: false,
  });

  await postUserMessage(thread.id, [{ type: "text", text: "What is the status?" }]);
  await fireRoutine(routine.id);
  for (let i = 0; i < 100 && isBusy(thread.id, bot.id); i++) await Bun.sleep(10);

  expect(prompts).toHaveLength(2);
  expect(prompts[0]).toContain("What is the status?");
  expect(prompts[0]).not.toContain("Scheduled run");
  expect(prompts[1]).toContain("Check quietly");
  expect(db.listMessages(thread.id).map((m) => m.author)).toEqual(["user", "bot"]);
  expect(db.getThread(thread.id)!.preview).toBe("Answered your question.");
});

test("a routine prompt too long for fresh history still tells the bot how to stay quiet", async () => {
  const thread = db.createThread("direct", [bot.id]);
  const prompts: string[] = [];
  providers.claude.run = async ({ prompt }, emit) => {
    prompts.push(prompt);
    emit({ type: "session", id: "long-routine-session" });
    emit({ type: "text", text: "[quiet]" });
  };
  const routine = db.saveRoutine({
    id: crypto.randomUUID(),
    botId: bot.id,
    name: "Long watch",
    cron: "0 8 * * *",
    prompt: "Check every dashboard. ".repeat(200),
    threadId: thread.id,
    enabled: false,
  });

  await fireRoutine(routine.id);

  expect(prompts).toHaveLength(1);
  expect(prompts[0]).toContain("[clipped]");
  expect(prompts[0]).toContain("reply with exactly [quiet]");
});

test("the quiet instruction leaves a routine prompt's full history budget to the prompt", async () => {
  const thread = db.createThread("direct", [bot.id]);
  const prompts: string[] = [];
  providers.claude.run = async ({ prompt }, emit) => {
    prompts.push(prompt);
    emit({ type: "session", id: "budget-routine-session" });
    emit({ type: "text", text: "Checkout is down." });
  };
  const routine = db.saveRoutine({
    id: crypto.randomUUID(),
    botId: bot.id,
    name: "Watch",
    cron: "0 8 * * *",
    prompt: `${"Check every dashboard. ".repeat(168)}FAILED: checkout is down.`,
    threadId: thread.id,
    enabled: false,
  });

  await fireRoutine(routine.id);

  expect(prompts).toHaveLength(1);
  expect(prompts[0]).not.toContain("[clipped]");
  expect(prompts[0]).toContain("FAILED: checkout is down.");
  expect(prompts[0]).toContain("reply with exactly [quiet]");
  expect(prompts[0]).not.toContain("notify_user");
});

test("overlapping routines from two bots in one group never restore a stale preview", async () => {
  const ops = teammate("Ops");
  const gates = new Map<string, ReturnType<typeof Promise.withResolvers<string>>>();
  providers.claude.run = async (opts, emit) => {
    const gate = Promise.withResolvers<string>();
    gates.set(opts.bot.id, gate);
    emit({ type: "session", id: crypto.randomUUID() });
    emit({ type: "text", text: await gate.promise });
  };
  const overlap = async (first: string, second: string) => {
    gates.clear();
    const group = db.createThread("group", [bot.id, ops.id], "Ops room");
    db.updateThread(group.id, { preview: "Before", updatedAt: 1_700_000_000_000 });
    const routine = (botId: string, name: string) =>
      db.saveRoutine({ id: crypto.randomUUID(), botId, name, cron: "0 8 * * *", prompt: "Check", threadId: group.id, enabled: false });
    const a = fireRoutine(routine(bot.id, "A").id);
    for (let i = 0; i < 300 && !gates.has(bot.id); i++) await Bun.sleep(10);
    const b = fireRoutine(routine(ops.id, "B").id);
    for (let i = 0; i < 300 && !gates.has(ops.id); i++) await Bun.sleep(10);
    gates.get(bot.id)!.resolve(first);
    await a;
    const afterFirst = db.getThread(group.id)!;
    gates.get(ops.id)!.resolve(second);
    await b;
    return { afterFirst, end: db.getThread(group.id)! };
  };

  const noisyThenQuiet = await overlap("Checkout is down.", "[quiet]");
  expect(noisyThenQuiet.end).toMatchObject({ preview: "Checkout is down.", updatedAt: noisyThenQuiet.afterFirst.updatedAt });

  const bothQuiet = await overlap("[quiet]", "[quiet]");
  expect(bothQuiet.end).toMatchObject({ preview: "Before", updatedAt: 1_700_000_000_000 });
});

test("a quiet routine that sees an unanswered group question still lets the bot answer it", async () => {
  const { postUserMessage } = await import("./orchestrator");
  const lead = teammate("Lead");
  const group = db.createThread("group", [lead.id, bot.id], "Standup");
  const leadGate = Promise.withResolvers<void>();
  const prompts: string[] = [];
  providers.claude.run = async (opts, emit) => {
    emit({ type: "session", id: crypto.randomUUID() });
    if (opts.bot.id === lead.id) {
      await leadGate.promise;
      return emit({ type: "text", text: "[pass]" });
    }
    prompts.push(opts.prompt);
    emit({ type: "text", text: opts.prompt.includes("Scheduled run") ? "[quiet]" : "Deploy is green." });
  };
  const routine = db.saveRoutine({ id: crypto.randomUUID(), botId: bot.id, name: "Watch", cron: "0 8 * * *", prompt: "Check quietly", threadId: group.id, enabled: false });

  await postUserMessage(group.id, [{ type: "text", text: "Is the deploy green?" }]);
  await fireRoutine(routine.id);
  leadGate.resolve();
  for (let i = 0; i < 300 && !db.listMessages(group.id).some((m) => (m.author === "bot" && m.status === "done") || m.author === "system"); i++) await Bun.sleep(10);

  expect(prompts[0]).toContain("use notify_user to ping their 1:1");
  expect(prompts.at(-1)).toContain("Is the deploy green?");
  expect(db.listMessages(group.id).map((m) => [m.author, m.botId])).toEqual([
    ["user", null],
    ["bot", bot.id],
  ]);
});

test("deleting the newest message never leaves a seen seq the next message would reuse", () => {
  const thread = db.createThread("direct", [bot.id]);
  db.addMessage({ threadId: thread.id, author: "user", parts: [{ type: "text", text: "one" }] });
  const placeholder = db.addMessage({ threadId: thread.id, author: "bot", botId: bot.id, parts: [], status: "streaming" });
  db.setMemberSession(thread.id, bot.id, "seen-session", placeholder.seq);

  db.deleteMessage(placeholder.id);
  const next = db.addMessage({ threadId: thread.id, author: "system", parts: [{ type: "text", text: "next" }] });

  expect(db.getMember(thread.id, bot.id)!.last_seen_seq).toBeLessThan(next.seq);
});

test("a routine without a thread runs in the bot's 1:1, and a quiet run leaves no new thread behind", async () => {
  const { directThread } = await import("./orchestrator");
  providers.claude.run = async (_opts, emit) => {
    emit({ type: "session", id: "direct-quiet-session" });
    emit({ type: "text", text: "[quiet]" });
  };
  const direct = directThread(bot.id);
  const before = db.listThreads().map((t) => t.id).sort();
  const routine = db.saveRoutine({ id: crypto.randomUUID(), botId: bot.id, name: "Fresh watch", cron: "0 8 * * *", prompt: "Check quietly", threadId: null, enabled: false });

  await fireRoutine(routine.id);
  await fireRoutine(routine.id);

  expect(db.listThreads().map((t) => t.id).sort()).toEqual(before);
  expect(db.getRoutine(routine.id)).toMatchObject({ threadId: direct.id });
  expect(db.getThread(direct.id)).toMatchObject({ preview: direct.preview, updatedAt: direct.updatedAt });
});

test("a routine still streaming when every group bot passes doesn't hide the nobody-took-it notice", async () => {
  const { postUserMessage } = await import("./orchestrator");
  const scout = teammate("Scout");
  const group = db.createThread("group", [scout.id, bot.id], "Triage");
  const routineGate = Promise.withResolvers<string>();
  const chiefGate = Promise.withResolvers<string>();
  let routineStarted = false;
  let chiefStarted = false;
  providers.claude.run = async (opts, emit) => {
    emit({ type: "session", id: crypto.randomUUID() });
    if (opts.bot.id === scout.id && opts.prompt.includes("Scheduled run")) {
      routineStarted = true;
      return emit({ type: "text", text: await routineGate.promise });
    }
    if (opts.bot.id === bot.id) {
      chiefStarted = true;
      return emit({ type: "text", text: await chiefGate.promise });
    }
    emit({ type: "text", text: "[pass]" });
  };
  const routine = db.saveRoutine({ id: crypto.randomUUID(), botId: scout.id, name: "Sweep", cron: "0 8 * * *", prompt: "Check quietly", threadId: group.id, enabled: false });

  await postUserMessage(group.id, [{ type: "text", text: "Who owns the outage?" }]);
  for (let i = 0; i < 300 && !chiefStarted; i++) await Bun.sleep(10);
  const run = fireRoutine(routine.id);
  for (let i = 0; i < 300 && !routineStarted; i++) await Bun.sleep(10);
  chiefGate.resolve("[pass]");
  for (let i = 0; i < 300 && !db.listMessages(group.id).some((m) => m.author === "system" && m.parts.some((p) => p.type === "text" && p.text.startsWith("Nobody took this one"))); i++) await Bun.sleep(10);
  routineGate.resolve("[quiet]");
  await run;

  expect(db.listMessages(group.id).map((m) => m.author)).toEqual(["user", "system"]);
});
