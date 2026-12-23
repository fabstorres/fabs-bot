import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [base, runDir] = process.argv.slice(2);
if (!base || !runDir) throw new Error("usage: bun repro.ts <server url> <run dir>");
const ctl = join(runDir, "ctl");
mkdirSync(ctl, { recursive: true });
writeFileSync(join(ctl, "opener-wait"), "8");
const callsLog = join(ctl, "calls.log");
const serverLog = join(runDir, "server.log");
const started = Date.now();
const t = () => `+${((Date.now() - started) / 1000).toFixed(1)}s`;
const say = (line: string) => console.log(`${t()} ${line}`);

async function api(method: string, path: string, body?: unknown) {
  const res = await fetch(base + path, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text}`);
  return text ? JSON.parse(text) : null;
}
const calls = () => (existsSync(callsLog) ? readFileSync(callsLog, "utf8") : "");
async function until(what: string, done: () => boolean | Promise<boolean>, seconds = 30) {
  for (let i = 0; i < seconds * 10; i++) {
    if (await done()) return true;
    await Bun.sleep(100);
  }
  say(`timed out waiting for: ${what}`);
  return false;
}
const sleepPid = (seconds: number) => Number(calls().match(new RegExp(`runs sleep ${seconds} pid=(\\d+)`))?.[1] ?? 0);
const isSleep = (pid: number, seconds: number) => {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").join(" ").trim() === `sleep ${seconds}`;
  } catch {
    return false;
  }
};
const screenBrowsers = (botId: string) =>
  readdirSync("/proc")
    .filter((p) => /^\d+$/.test(p) && Number(p) !== process.pid)
    .filter((p) => {
      try {
        return readFileSync(`/proc/${p}/cmdline`, "utf8").includes(join("screens", botId));
      } catch {
        return false;
      }
    }).length;
const lines = (text: string) => text.split("\n").filter(Boolean);

await api("PUT", "/api/providers/claude", { binaryPath: join(import.meta.dir, "standin-cli.ts"), env: { STANDIN_CTL: ctl } });
const bot = (name: string) => api("POST", "/api/bots", { name, provider: "claude", model: "claude-haiku-5-5", autonomy: name === "Carder" ? "ask" : "full" });
const [asker, helper, second, boss, worker, opener, carder] = await Promise.all(["Asker", "Helper", "Second", "Boss", "Worker", "Opener", "Carder"].map(bot));
const direct = async (b: { id: string }, text: string) => {
  const thread = await api("POST", `/api/bots/${b.id}/direct`);
  await api("POST", `/api/threads/${thread.id}/messages`, { text });
  return thread.id as string;
};

const group = await api("POST", "/api/threads", { botIds: [helper.id, second.id], title: "Team", text: "Roll call, everyone." });
const askerChat = await direct(asker, "Ask Helper to run the long job, then tell me what it said.");
const bossChat = await direct(boss, "Ask Worker to count to three.");
const openerChat = await direct(opener, "Open your screen.");
const carderChat = await direct(carder, "Clean the build folder.");
await until("both of Helper's sleeps and Worker's turn", () => !!sleepPid(311) && !!sleepPid(312) && calls().includes("worker turn start"));
await until("Opener's first screen_open and Carder's approval card", () => calls().includes("opener tool_call returned") && calls().includes("carder calls approve"), 60);
console.log(JSON.stringify({ group: group.id, askerChat, bossChat, openerChat, carderChat }));

const logFrom = statSync(serverLog).size;
const callsFrom = calls().length;
say(`Helper's sleeps running: 311=${isSleep(sleepPid(311), 311)} 312=${isSleep(sleepPid(312), 312)}; Opener screen browsers: ${screenBrowsers(opener.id)}`);
for (const [name, b] of [["Helper", helper], ["Boss", boss], ["Opener", opener], ["Carder", carder]] as const) {
  const before = Date.now();
  await api("DELETE", `/api/bots/${b.id}`);
  say(`DELETE ${name} answered in ${Date.now() - before} ms`);
}

for (let i = 0; i < 12; i++) {
  await Bun.sleep(1000);
  say(`sleep 311 alive=${isSleep(sleepPid(311), 311)} sleep 312 alive=${isSleep(sleepPid(312), 312)} opener screen browsers=${screenBrowsers(opener.id)}`);
}

console.log("== stand-in calls after the deletes");
for (const line of lines(calls().slice(callsFrom))) console.log(line);
console.log("== server.log after the deletes");
for (const line of lines(readFileSync(serverLog, "utf8").slice(logFrom))) console.log(line);
