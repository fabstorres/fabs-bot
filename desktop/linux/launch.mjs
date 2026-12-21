import { spawn } from "node:child_process";
import { mkdirSync, openSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const root = import.meta.dir;
const app = join(root, "resources/app");
const bunFolder = join(root, "usr/bin");
const appImage = process.env.APPDIR ?? root;
const origin = `http://127.0.0.1:${Number(process.env.FABS_PORT ?? 4800)}`;
const state = join(process.env.XDG_STATE_HOME ?? join(homedir(), ".local/state"), "fabs-bot");
const log = join(state, "server.log");
const serverLock = 8;
const windowLock = 9;
let server;
let serverExited;
let serverRunning = false;
let desktop;

function flock(mode, lock) {
  const child = spawn("flock", [mode, "3"], { stdio: ["ignore", "ignore", "inherit", lock] });
  return new Promise((resolve) => child.once("exit", (code) => resolve(code === 0)));
}

async function ready() {
  try {
    const response = await fetch(`${origin}/api/host`, { signal: AbortSignal.timeout(1000) });
    const host = response.ok ? await response.json() : null;
    return typeof host?.version === "string" && typeof host?.workRoot === "string";
  } catch {
    return false;
  }
}

function openLog() {
  try {
    mkdirSync(state, { recursive: true });
    return openSync(log, "a", 0o600);
  } catch (error) {
    console.error(error);
    return "ignore";
  }
}

function serverEnv() {
  const env = { ...process.env };
  const addedByAppImage = (entry) => entry !== bunFolder && `${entry}/`.startsWith(`${appImage}/`);
  for (const name of ["APPDIR", "PATH", "LD_LIBRARY_PATH", "XDG_DATA_DIRS", "GSETTINGS_SCHEMA_DIR"]) {
    const kept = env[name]?.split(":").filter((entry) => !addedByAppImage(entry));
    if (kept?.length) env[name] = kept.join(":");
    else delete env[name];
  }
  return env;
}

function startServer() {
  const out = openLog();
  server = spawn(join(bunFolder, "bun"), [join(app, "server/index.ts")], { cwd: app, env: serverEnv(), detached: true, stdio: ["ignore", out, out] });
  serverRunning = true;
  serverExited = new Promise((resolve) => server.once("exit", resolve)).then(() => (serverRunning = false));
}

async function waitForServer() {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (await ready()) return;
    if (!server && (await flock("--nonblock", serverLock))) startServer();
    if (server && !serverRunning) break;
    await Bun.sleep(100);
  }
  console.error(`Fabs Bot could not start its server. See ${log}`);
}

function signalServer(signal) {
  try {
    process.kill(-server.pid, signal);
  } catch {}
}

async function stopServer() {
  if (!server) return;
  signalServer("SIGTERM");
  await Promise.race([serverExited, Bun.sleep(6000)]);
  signalServer("SIGKILL");
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, async () => {
    desktop?.kill("SIGTERM");
    await stopServer();
    process.exit(0);
  });
}

await waitForServer();
desktop = spawn(join(root, "fabs-bot-app"), process.argv.slice(2), { stdio: "inherit" });
const code = await new Promise((resolve) => {
  desktop.once("exit", resolve);
  desktop.once("error", () => resolve(1));
});
if (serverRunning) await flock("--exclusive", windowLock);
await stopServer();
process.exit(code ?? 1);
