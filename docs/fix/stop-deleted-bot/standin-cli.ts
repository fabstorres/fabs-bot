#!/usr/bin/env bun
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

const CTL = process.env.STANDIN_CTL ?? join(import.meta.dir, "ctl");
mkdirSync(CTL, { recursive: true });
const args = process.argv.slice(2);
const stamp = () => new Date().toISOString().slice(11, 23);
const log = (line: string) => appendFileSync(join(CTL, "calls.log"), `${stamp()} pid=${process.pid} ${line}\n`);
const setting = (name: string, fallback: number) => (existsSync(join(CTL, name)) ? Number(readFileSync(join(CTL, name), "utf8").trim()) : fallback);
const out = (o: object) => process.stdout.write(JSON.stringify(o) + "\n");

if (args[0] === "--version") {
  console.log("9.9.9 (stand-in)");
  process.exit(0);
}
if (args[0] === "mcp" && args[1] === "list") {
  console.log(args.includes("--json") ? "[]" : "No MCP servers configured.");
  process.exit(0);
}

const me = basename(process.cwd());
const config = JSON.parse(args[args.indexOf("--mcp-config") + 1]!);
const mcpUrl: string = config.mcpServers.fabsbot.url;
const session = args.includes("--resume") ? args[args.indexOf("--resume") + 1]! : crypto.randomUUID();
const prompt = await Bun.stdin.text();
log(`${me} turn start${args.includes("--resume") ? " (resumed)" : ""}`);

let child: Bun.Subprocess | null = null;
const stopped = Promise.withResolvers<void>();
process.on("SIGTERM", () => {
  log(`${me} got SIGTERM${child ? `, stopping its sleep pid=${child.pid}` : ""}`);
  child?.kill("SIGTERM");
  if (me === "opener") return stopped.resolve();
  process.exit(143);
});

let calls = 0;
out({ type: "system", subtype: "init", session_id: session });
const say = (text: string) => {
  out({ type: "stream_event", event: { type: "content_block_start", content_block: { type: "text" } } });
  out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text } } });
};
const finish = () => out({ type: "result", subtype: "success", is_error: false, session_id: session, result: "", usage: {}, total_cost_usd: 0 });
async function call(name: string, input: object) {
  const id = `call_${++calls}`;
  out({ type: "assistant", message: { content: [{ type: "tool_use", id, name: `mcp__fabsbot__${name}`, input }] } });
  log(`${me} calls ${name}`);
  const res = await fetch(mcpUrl, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: calls, method: "tools/call", params: { name, arguments: input } }),
  });
  const text = res.ok ? (((await res.json()) as any).result?.content?.[0]?.text ?? "") : `HTTP ${res.status} ${await res.text()}`;
  log(`${me} ${name} returned: ${text.replace(/\s+/g, " ").slice(0, 200)}`);
  out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, is_error: !res.ok, content: text }] } });
  return text;
}
async function shell(seconds: number) {
  out({ type: "assistant", message: { content: [{ type: "tool_use", id: `bash_${seconds}`, name: "Bash", input: { command: `sleep ${seconds}` } }] } });
  child = Bun.spawn(["sleep", String(seconds)]);
  log(`${me} runs sleep ${seconds} pid=${child.pid}`);
  await child.exited;
  child = null;
  log(`${me} sleep ${seconds} ended`);
  out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: `bash_${seconds}`, is_error: false, content: "" }] } });
}

if (me === "asker" && /don't ask/i.test(prompt)) {
  const notes = prompt.split("\n\n").filter((p) => /answer(ed)? you/i.test(p));
  say(`Not asking Helper again. Notes I got (${notes.length}): ${notes.join(" | ")}`);
} else if (me === "asker") {
  const reply = await call("message_bot", { bot: "Helper", message: "Run the long job and tell me when it's done." });
  say(`message_bot gave me: ${reply}`);
  await Bun.sleep(setting("asker-linger", 0) * 1000);
} else if (me === "helper") {
  await shell(prompt.includes("Run the long job") ? 312 : 311);
  say("Helper finished the long job.");
} else if (me === "boss") {
  const reply = await call("message_bot", { bot: "Worker", message: "Count to three slowly." });
  say(`Boss heard: ${reply}`);
} else if (me === "worker") {
  await Bun.sleep(setting("worker-sleep", 8) * 1000);
  say("Worker counted to three.");
} else if (me === "opener") {
  const page = { name: "screen_open", arguments: { url: "data:text/html,<title>opener</title>" } };
  await call("tool_call", page);
  await Promise.race([stopped.promise, Bun.sleep(setting("opener-wait", 20) * 1000)]);
  const again = await call("tool_call", page);
  say(again.startsWith("HTTP") ? `Opener couldn't open its screen again: ${again}` : "Opener opened its screen again.");
} else if (me === "carder") {
  const decision = await call("approve", { tool_name: "Bash", input: { command: "rm -rf build" } });
  say(`Carder got: ${decision}`);
} else {
  say(`Stand-in reply from ${me}.`);
}
finish();
log(`${me} exits`);
