import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { closeSync, mkdirSync, openSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { EXIT_ALREADY_RUNNING } from "../../shared/types";

let server: ChildProcess | null = null;
let failed = false;

function openLog() {
  const folder = join(process.env.XDG_STATE_HOME ?? join(homedir(), ".local/state"), "fabs-bot");
  try {
    mkdirSync(folder, { recursive: true });
    return openSync(join(folder, "server.log"), "a", 0o600);
  } catch (error) {
    console.error(error);
    return "ignore";
  }
}

function killGroup(pid: number) {
  try {
    process.kill(-pid, "SIGKILL");
  } catch {}
}

function spawnServer(log: number | "ignore") {
  const child = spawn(join(dirname(process.execPath), "fabs-bot"), ["--headless", "--stop-with-app"], { detached: true, stdio: ["pipe", log, log] });
  child.once("exit", (code) => {
    killGroup(child.pid!);
    server = null;
    failed = code !== EXIT_ALREADY_RUNNING;
  });
  server = child;
}

export async function startServer(answers: () => Promise<boolean>) {
  const log = openLog();
  const deadline = Date.now() + 15_000;
  failed = false;
  while (!failed && !(await answers()) && Date.now() < deadline) {
    if (!server) spawnServer(log);
    await sleep(100);
  }
  if (log !== "ignore") closeSync(log);
}

export const ownsServer = () => server !== null;

export async function stopServer() {
  const child = server;
  if (!child) return;
  const hung = setTimeout(() => killGroup(child.pid!), 6000);
  child.stdin?.end();
  await once(child, "exit");
  clearTimeout(hung);
}
