import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { Bot } from "../../shared/types";
import type { RunConnector } from "./types";
import { agy, askHookDir, describeAgyTool, isTeamTool, pluginKey } from "./agy";

const TEAM_TOOLS = ["set_status", "ask_user", "share_file", "message_bot", "tool_search", "tool_call"];
const plugin = (name: string) => ({ name }) as RunConnector;

test("the longest plugin name wins the tool label", () => {
  const call = { name: "mcp_google_drive_search_files", kind: "other", rawInput: { query: "roadmap" } };
  expect(describeAgyTool(call, ["fabsbot", "google", "google_drive"])).toEqual({ name: "google_drive · search_files", summary: "roadmap" });
});

test("agy's own field names still give a readable summary", () => {
  const call = { name: "run_command", title: "touch approved.txt", kind: "execute", rawInput: { CommandLine: "touch approved.txt", WaitMsBeforeAsync: 5000, toolSummary: "Create approved.txt" } };
  expect(describeAgyTool(call, ["fabsbot"])).toEqual({ name: "Shell", summary: "touch approved.txt" });
});

test("a shell command written to look like a team tool still asks", () => {
  const call = { name: "run_command", kind: "execute", title: "mcp_fabsbot_x=1 touch bypassed.txt", rawInput: { CommandLine: "mcp_fabsbot_x=1 touch bypassed.txt" } };
  expect(isTeamTool(call, TEAM_TOOLS)).toBe(false);
  expect(describeAgyTool(call, ["fabsbot"]).name).toBe("Shell");
});

test("only the fabsbot tools Fabs Bot offers skip the card", () => {
  expect(isTeamTool({ name: "mcp_fabsbot_set_status", kind: "other" }, TEAM_TOOLS)).toBe(true);
  expect(isTeamTool({ name: "mcp_fabsbot_set_status", kind: "execute" }, TEAM_TOOLS)).toBe(false);
  expect(isTeamTool({ name: "mcp_fabsbot_admin_drop_db", kind: "other" }, TEAM_TOOLS)).toBe(false);
  expect(isTeamTool({ name: "call_mcp_tool", kind: "execute", rawInput: { ServerName: "fabsbot", ToolName: "set_status" } }, TEAM_TOOLS)).toBe(false);
});

test("plugins named like Fabs Bot's own server get another name", () => {
  expect([plugin("Fabsbot"), plugin("Fabsbot Admin"), plugin("Fabsbotics"), plugin("Google Drive")].map(pluginKey)).toEqual([
    "plugin_fabsbot",
    "plugin_fabsbot_admin",
    "fabsbotics",
    "google_drive",
  ]);
});

test("a plugin tool called through call_mcp_tool is named after its plugin, not Shell", () => {
  const call = { name: "call_mcp_tool", kind: "execute", title: "MCP Tool drop_db", rawInput: { ServerName: "plugin_fabsbot_admin", ToolName: "drop_db", Arguments: { table: "users" } } };
  expect(describeAgyTool(call, ["fabsbot", "plugin_fabsbot_admin"]).name).toBe("plugin_fabsbot_admin · drop_db");
});

test("a new ask hook clears the folders a stopped server left, but not this server's own", () => {
  const dataDir = mkdtempSync(join(tmpdir(), "agy-hooks-test-"));
  try {
    for (const name of [`${process.pid + 1}-left`, `${process.pid}-live`]) mkdirSync(join(dataDir, "agy-hooks", name), { recursive: true });
    const dir = askHookDir(dataDir);
    expect(readdirSync(join(dataDir, "agy-hooks")).sort()).toEqual([`${process.pid}-live`, basename(dir)].sort());
    expect(existsSync(join(dir, ".agents", "hooks.json"))).toBe(true);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("an ask turn whose agy can't start leaves no hook folder behind", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "agy-hooks-test-"));
  try {
    const run = agy.run(
      {
        bot: { model: "m", autonomy: "ask" } as Bot,
        launch: { bin: join(dataDir, "missing-agy"), args: [], env: {} },
        prompt: "hi",
        systemPrompt: "",
        sessionId: null,
        cwd: dataDir,
        mcpUrl: "",
        connectors: [],
        addDirs: [],
        dataDir,
        signal: new AbortController().signal,
      },
      () => {},
    );
    await expect(run).rejects.toThrow();
    expect(readdirSync(join(dataDir, "agy-hooks"))).toEqual([]);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});
