import "./data-lock";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { DATA_DIR } from "./config";

const STOP_WAIT_MS = 6_000;
const KILL_WAIT_MS = 1_000;
const folder = createHash("sha256").update(realpathSync(DATA_DIR)).digest("hex").slice(0, 16);
const thisRun = `${folder}.${crypto.randomUUID()}`;
process.env.FABS_BOT_RUN = thisRun;

function runOf(pid: string): string | undefined {
  try {
    const entry = readFileSync(`/proc/${pid}/environ`, "utf8").split("\0").find((e) => e.startsWith("FABS_BOT_RUN="));
    return entry?.slice("FABS_BOT_RUN=".length);
  } catch {
    return undefined;
  }
}

function parentOf(pid: number): number {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    return Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
  } catch {
    return 0;
  }
}

function selfAndAncestors(): Set<number> {
  const pids = new Set<number>();
  for (let pid = process.pid; pid > 1 && !pids.has(pid); pid = parentOf(pid)) pids.add(pid);
  return pids;
}

function leftovers(): number[] {
  if (process.platform !== "linux") return [];
  const own = selfAndAncestors();
  return readdirSync("/proc")
    .filter((pid) => /^\d+$/.test(pid) && !own.has(Number(pid)))
    .filter((pid) => {
      const run = runOf(pid);
      return run !== undefined && run !== thisRun && run.startsWith(`${folder}.`);
    })
    .map(Number);
}

function send(pids: number[], signal: NodeJS.Signals) {
  for (const pid of pids) {
    try {
      process.kill(pid, signal);
    } catch {}
  }
}

export async function stopLeftovers() {
  let left = leftovers();
  if (!left.length) return;
  console.log(`  stopping ${left.length} program${left.length === 1 ? "" : "s"} the bots left running before this start`);
  send(left, "SIGTERM");
  const stopBy = Date.now() + STOP_WAIT_MS;
  left = leftovers();
  while (left.length && Date.now() < stopBy) {
    await Bun.sleep(100);
    left = leftovers();
  }
  const killBy = Date.now() + KILL_WAIT_MS;
  while (left.length && Date.now() < killBy) {
    send(left, "SIGKILL");
    await Bun.sleep(50);
    left = leftovers();
  }
}
