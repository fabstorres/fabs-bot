import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const [providerPath, scenario] = process.argv.slice(2) as [string, "ignore-term" | "stop-during-resume" | "env"];
const { agy } = await import(providerPath);
const t0 = Date.now();
const log = join(mkdtempSync(join(tmpdir(), "fake-agy-")), "fake.log");
const env = { T0: String(t0), FAKE_LOG: log, IGNORE_TERM: scenario === "ignore-term" ? "1" : "0", RESUME_DELAY: "3000", FABS_MCP_TOKEN_DEMO: "stand-in-token" };
const ctrl = new AbortController();
const events: string[] = [];
const abortAt = scenario === "stop-during-resume" ? 500 : 1500;
setTimeout(() => (events.push(`${Date.now() - t0}ms Stop pressed`), ctrl.abort()), abortAt);
const o = {
  bot: { model: "stand-in-model", autonomy: "full" },
  launch: { bin: join(import.meta.dir, "agy"), args: [], env },
  prompt: "hi", systemPrompt: "x", sessionId: scenario === "stop-during-resume" ? "s-old" : null,
  cwd: tmpdir(), mcpUrl: "http://127.0.0.1:1/mcp/x", connectors: [{ name: "Demo", kind: "http", url: "http://127.0.0.1:1/demo", headers: {}, tokenEnv: "FABS_MCP_TOKEN_DEMO" }], addDirs: [], signal: ctrl.signal,
  scrub: (s: string) => s, approve: async () => "deny", teamTools: [],
};
const run = agy.run(o, (e: any) => events.push(`${Date.now() - t0}ms emit ${e.type}${e.message ? `: ${e.message}` : ""}`));
const outcome = await Promise.race([run.then(() => "run() finished"), Bun.sleep(15000).then(() => "run() still waiting after 15 s")]);
console.log(`${Date.now() - t0}ms ${outcome}`);
for (const line of events) console.log(line);
const fake = existsSync(log) ? readFileSync(log, "utf8") : "";
console.log(fake.trim().split("\n").map((l) => `stand-in: ${l}`).join("\n"));
const pid = Number(fake.match(/started pid (\d+)/)?.[1]);
let alive = false;
try { process.kill(pid, 0); alive = true; } catch {}
console.log(`stand-in process ${pid} ${alive ? "STILL RUNNING" : "gone"}`);
if (alive) process.kill(pid, "SIGKILL");
process.exit(0);
