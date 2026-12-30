import { Cron } from "croner";
import type { Routine } from "../shared/types";
import * as db from "./db";

const jobs = new Map<string, Cron>();

export function stopRoutines() {
  for (const j of jobs.values()) j.stop();
  jobs.clear();
}

/** Rebuild cron jobs from the database. Cheap; call after any routine change. */
export function reschedule() {
  stopRoutines();
  for (const r of db.listRoutines()) {
    if (!r.enabled) continue;
    try {
      jobs.set(r.id, new Cron(r.cron, { protect: true }, () => void fireRoutine(r.id)));
    } catch (e) {
      console.warn(`routine ${r.name}: bad cron "${r.cron}"`, e);
    }
  }
}

export function withNextRun(r: Routine): Routine {
  return { ...r, nextRunAt: jobs.get(r.id)?.nextRun()?.getTime() ?? null };
}

export async function fireRoutine(id: string) {
  const r = db.getRoutine(id);
  if (!r) return;
  // Imported lazily to avoid a cycle (orchestrator → mcp → scheduler).
  const { directThread, runTurn } = await import("./orchestrator");
  const chat = r.threadId ? db.getThread(r.threadId) : null;
  const thread = chat?.memberIds.includes(r.botId) ? chat : directThread(r.botId, { actor: "scheduler" });
  db.markRoutineRun(r.id, thread.id);
  await runTurn(thread.id, r.botId, { priority: "background", canQuiet: true, routine: { name: r.name, prompt: r.prompt } });
}
