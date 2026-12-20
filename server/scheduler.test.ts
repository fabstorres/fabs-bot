import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const scratch = mkdtempSync(join(tmpdir(), "fabs-scheduler-test-"));
process.env.FABS_DATA_DIR = join(scratch, "data");
process.env.FABS_WORK_ROOT = join(scratch, "work");
const db = await import("./db");
const { reschedule, withNextRun } = await import("./scheduler");

const bot = db.saveBot({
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
  autonomy: "ask",
  connectorIds: [],
  isTeamLead: false,
});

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
