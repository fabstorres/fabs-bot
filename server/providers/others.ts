/**
 * Best-effort adapters for CLIs that can't take our MCP tools per-run.
 * These bots still chat, work in their workspace, and join group threads via @mentions.
 */
import { clip, parseJson, spawnLines, summarizeToolInput } from "./spawn";
import type { Provider, RunOptions } from "./types";

function withPersona(o: RunOptions) {
  return `<instructions>\n${o.systemPrompt}\n</instructions>\n\n${o.prompt}`;
}

export const opencode: Provider = {
  id: "opencode",
  label: "OpenCode",
  bin: "opencode",
  supportsTools: false,
  resumable: true,
  note: "Model format is provider/model. App tools aren't wired in yet.",
  models: [
    { id: "anthropic/claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
    { id: "openai/gpt-5.5", name: "GPT-5.5" },
  ],

  async run(o, emit) {
    const cmd = [o.launch.bin, "run", ...o.launch.args, "--format", "json", "--dir", o.cwd];
    if (o.bot.autonomy === "full") cmd.push("--dangerously-skip-permissions");
    if (o.bot.model) cmd.push("-m", o.bot.model);
    if (o.sessionId) cmd.push("-s", o.sessionId);
    cmd.push(withPersona(o));
    let sawSession = false;
    let failed = false;
    const { code, stderr } = await spawnLines({
      cmd,
      cwd: o.cwd,
      env: o.launch.env,
      signal: o.signal,
      onLine(line) {
        const ev = parseJson(line);
        if (!ev) return;
        if (ev.sessionID && !sawSession) {
          sawSession = true;
          emit({ type: "session", id: ev.sessionID });
        }
        const part = ev.part ?? {};
        if (ev.type === "text" && part.text) {
          emit({ type: "text.break" });
          emit({ type: "text", text: part.text });
        } else if (ev.type === "tool_use") {
          const id = part.callID ?? part.id ?? crypto.randomUUID();
          emit({ type: "tool.start", id, name: part.tool ?? "tool", summary: summarizeToolInput(part.tool, part.state?.input, o.scrub) });
          if (part.state?.status === "completed" || part.state?.status === "error")
            emit({ type: "tool.end", id, error: part.state.status === "error" });
        } else if (ev.type === "error") {
          failed = true;
          emit({ type: "error", message: clip(o.scrub ? o.scrub(ev.error?.data?.message ?? ev.error?.name ?? "OpenCode error") : (ev.error?.data?.message ?? ev.error?.name ?? "OpenCode error"), 400) });
        }
      },
    });
    if (code !== 0 && !failed) emit({ type: "error", message: stderr.trim() || `opencode exited with code ${code}` });
    emit({ type: "done" });
  },
};
