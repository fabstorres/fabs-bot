import "./data-lock";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { DATA_DIR } from "./config";

const STOP_WAIT_MS = 3_000;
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

function leftovers(): number[] {
  if (process.platform !== "linux") return [];
  return readdirSync("/proc")
    .filter((pid) => /^\d+$/.test(pid) && Number(pid) !== process.pid)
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
  const found = leftovers();
  if (!found.length) return;
  console.log(`  stopping ${found.length} program${found.length === 1 ? "" : "s"} the bots left running before this start`);
  send(found, "SIGTERM");
  const deadline = Date.now() + STOP_WAIT_MS;
  while (Date.now() < deadline && leftovers().length) await Bun.sleep(100);
  send(leftovers(), "SIGKILL");
}
