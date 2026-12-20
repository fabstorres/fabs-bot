import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Bot } from "../shared/types";

const scratch = mkdtempSync(join(tmpdir(), "fabs-memory-test-"));
process.env.FABS_DATA_DIR = join(scratch, "data");
process.env.FABS_WORK_ROOT = join(scratch, "work");
const db = await import("./db");
const { SHARED_DIR } = await import("./config");
const { ensureBotMemory, ensureSharedUserMemory } = await import("./memory");
const { harnessPrefix, systemPrompt } = await import("./orchestrator");

const chief: Bot = db.saveBot({
  id: crypto.randomUUID(),
  name: "Chief",
  label: "",
  role: "",
  instructions: "",
  shape: "blob",
  color: "#888888",
  provider: "claude",
  model: "claude-haiku-5-5",
  cwd: join(scratch, "work", "Chief"),
  autonomy: "full",
  connectorIds: [],
  isTeamLead: false,
});

test("memory bootstrap never overwrites existing USER.md or MEMORY.md", () => {
  const userFile = join(SHARED_DIR, "USER.md");
  const memoryFile = join(chief.cwd, "MEMORY.md");
  mkdirSync(chief.cwd, { recursive: true });
  writeFileSync(userFile, "likes tea");
  writeFileSync(memoryFile, "ships on fridays");

  ensureSharedUserMemory();
  ensureBotMemory(chief.cwd);
  ensureBotMemory(chief.cwd);

  expect(readFileSync(userFile, "utf8")).toBe("likes tea");
  expect(readFileSync(memoryFile, "utf8")).toBe("ships on fridays");
  expect(statSync(join(chief.cwd, "notes")).isDirectory()).toBe(true);
});

test("editing memory files leaves the harness prefix unchanged", () => {
  const thread = db.createThread("direct", [chief.id], "");
  ensureSharedUserMemory();
  ensureBotMemory(chief.cwd);
  const before = harnessPrefix(systemPrompt(chief, thread), []);

  writeFileSync(join(SHARED_DIR, "USER.md"), "# User\n\nPrefers metric units.\n");
  writeFileSync(join(chief.cwd, "MEMORY.md"), "# Memory\n\nRelease checklist lives in docs/release.md.\n");
  writeFileSync(join(chief.cwd, "notes", "2026-12-19.md"), "Asked for a weekly summary.\n");

  const prompt = systemPrompt(chief, thread);
  expect(harnessPrefix(prompt, []).prefixHash).toBe(before.prefixHash);
  expect(prompt).not.toContain("Prefers metric units");
});
