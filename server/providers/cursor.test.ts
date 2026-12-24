import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const scratch = mkdtempSync(join(tmpdir(), "fabs-cursor-test-"));
process.env.FABS_DATA_DIR = join(scratch, "data");
const { cursor, cursorUsage, isTeamTool } = await import("./cursor");
const { DATA_DIR } = await import("../config");

test("only fabsbot's own team tools skip the Allow card", () => {
  const teamTools = ["message_bot"];
  const call = (serverName: string, toolName: string) => ({ kind: "mcp" as const, serverName, toolName, args: {} });
  expect(isTeamTool(call("fabsbot", "message_bot"), teamTools)).toBe(true);
  expect(isTeamTool(call("fabsbot", "not_a_tool"), teamTools)).toBe(false);
  expect(isTeamTool(call("notes", "message_bot"), teamTools)).toBe(false);
  expect(isTeamTool({ kind: "shell", command: "message_bot", workingDirectory: "" }, teamTools)).toBe(false);
});

test("cached tokens aren't counted twice", () => {
  const usage = { inputTokens: 30_644, outputTokens: 159, cacheReadTokens: 21_760, cacheWriteTokens: 0, totalTokens: 30_803 };
  expect(cursorUsage(usage)).toMatchObject({ inputTokens: 8_884, cacheReadTokens: 21_760, outputTokens: 159 });
});

test("an expired sign-in asks to sign in again instead of using the old key", async () => {
  mkdirSync(join(DATA_DIR, "cursor"), { recursive: true });
  writeFileSync(join(DATA_DIR, "cursor", "key.json"), JSON.stringify({ apiKey: "old", apiKeyExpiresAtMs: Date.now() - 1 }));
  expect(cursor.signIn?.status()).toMatchObject({ state: "signed-out", problem: "Your sign-in expired. Sign in again." });
  expect(await cursor.listModels?.({ bin: "", args: [], env: {} })).toEqual([]);
});
