import { appendFileSync } from "node:fs";
const t0 = Number(process.env.T0 ?? Date.now());
const log = (line: string) => appendFileSync(process.env.FAKE_LOG!, `${Date.now() - t0}ms ${line}\n`);
log(`started pid ${process.pid}`);
log(`token variables in my environment: ${Object.keys(process.env).filter((k) => k.startsWith("FABS_MCP_TOKEN")).join(", ") || "none"}`);
if (process.env.IGNORE_TERM === "1") { process.on("SIGTERM", () => log("got SIGTERM, ignoring it")); setInterval(() => {}, 1000); }
const send = (m: object) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
const caps = { mcpCapabilities: { http: true }, sessionCapabilities: { resume: {} }, _meta: { antigravity: { systemPrompt: { append: true } } } };
let buf = "";
for await (const chunk of Bun.stdin.stream()) {
  buf += new TextDecoder().decode(chunk);
  let nl: number;
  while ((nl = buf.indexOf("\n")) >= 0) {
    const m = JSON.parse(buf.slice(0, nl));
    buf = buf.slice(nl + 1);
    log(`got ${m.method}`);
    for (const srv of m.params?.mcpServers ?? []) log(`  mcp server ${srv.name}: headers ${(srv.headers ?? []).map((h: any) => h.name).join(", ") || "none"}`);
    if (m.method === "initialize") send({ id: m.id, result: { agentCapabilities: caps, agentInfo: { version: "stand-in" } } });
    else if (m.method === "session/new") send({ id: m.id, result: { sessionId: "s-new" } });
    else if (m.method === "session/resume") setTimeout(() => send({ id: m.id, result: {} }), Number(process.env.RESUME_DELAY ?? 0));
    else if (m.method === "session/set_model") send({ id: m.id, result: {} });
  }
}
log("stdin closed");
await new Promise(() => {});
