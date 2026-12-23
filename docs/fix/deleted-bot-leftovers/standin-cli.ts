#!/usr/bin/env bun
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

const CTL = join(import.meta.dir, "ctl");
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
  if (args.includes("--json")) {
    console.log("[]");
    process.exit(0);
  }
  const wait = setting("scan-sleep", 0);
  log(`mcp list start, sleeping ${wait}s`);
  await Bun.sleep(wait * 1000);
  console.log("standin-docs: https://docs.example.invalid/mcp (HTTP) - ✓ Connected");
  log("mcp list printed one server");
  process.exit(0);
}

const me = basename(process.cwd());
const config = JSON.parse(args[args.indexOf("--mcp-config") + 1]!);
const mcpUrl: string = config.mcpServers.fabsbot.url;
const session = args.includes("--resume") ? args[args.indexOf("--resume") + 1]! : crypto.randomUUID();
const prompt = await Bun.stdin.text();
writeFileSync(join(CTL, `${me}-prompt-${Date.now()}.txt`), prompt);
log(`${me} turn start${args.includes("--resume") ? " (resumed)" : ""}`);
process.on("SIGTERM", () => {
  log(`${me} got SIGTERM`);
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
  const body = (await res.json()) as any;
  const text: string = body.result?.content?.[0]?.text ?? body.error?.message ?? "";
  log(`${me} ${name} returned: ${text.replace(/\s+/g, " ").slice(0, 160)}`);
  out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, is_error: !!body.result?.isError, content: text }] } });
  return text;
}

if (me === "asker") {
  const notes = prompt.split("\n\n").filter((p) => /answer(ed)? you/i.test(p));
  if (/don't ask/i.test(prompt)) {
    say(`Not asking Helper again. Notes I got (${notes.length}): ${notes.join(" | ")}`);
  } else {
    const reply = await call("message_bot", { bot: "Helper", message: "Run the long job and tell me when it's done." });
    say(reply);
    await Bun.sleep(setting("asker-sleep", 0) * 1000);
  }
  finish();
} else if (me === "helper") {
  await Bun.sleep(setting("helper-sleep", 120) * 1000);
  say("Helper finished the long job.");
  finish();
} else if (me === "carder" && prompt.includes("Work for a while")) {
  log("carder works for a while");
  await Bun.sleep(setting("carder-work", 60) * 1000);
  say("Carder finished working.");
  finish();
} else if (me === "carder") {
  await call("ask_user", { question: "Which color should the logo be?", options: ["Blue", "Green"] });
  say("I asked you a question.");
  finish();
  log("carder printed its result, lingering");
  await Bun.sleep(setting("carder-linger", 20) * 1000);
} else {
  say(`Stand-in reply from ${me}.`);
  finish();
}
log(`${me} exits`);
