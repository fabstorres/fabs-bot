import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Bot } from "../shared/types";

const scratch = mkdtempSync(join(tmpdir(), "fabs-memory-test-"));
process.env.FABS_DATA_DIR = join(scratch, "data");
process.env.FABS_WORK_ROOT = join(scratch, "work");
const db = await import("./db");
const { SHARED_DIR, WORK_ROOT } = await import("./config");
const { botMemoryDir, ensureBotMemory, ensureSharedUserMemory } = await import("./memory");
const { harnessPrefix, isBusy, postUserMessage, systemPrompt } = await import("./orchestrator");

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
  cwd: join(WORK_ROOT, `memory-chief-${crypto.randomUUID()}`),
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
  ensureBotMemory(chief);
  ensureBotMemory(chief);

  expect(readFileSync(userFile, "utf8")).toBe("likes tea");
  expect(readFileSync(memoryFile, "utf8")).toBe("ships on fridays");
  expect(statSync(join(chief.cwd, "notes")).isDirectory()).toBe(true);
});

test("editing memory files leaves the harness prefix unchanged", () => {
  const thread = db.createThread("direct", [chief.id], "");
  ensureSharedUserMemory();
  ensureBotMemory(chief);
  const before = harnessPrefix(systemPrompt(chief, thread), []);

  writeFileSync(join(SHARED_DIR, "USER.md"), "# User\n\nPrefers metric units.\n");
  writeFileSync(join(chief.cwd, "MEMORY.md"), "# Memory\n\nRelease checklist lives in docs/release.md.\n");
  writeFileSync(join(chief.cwd, "notes", "2026-12-19.md"), "Asked for a weekly summary.\n");

  const prompt = systemPrompt(chief, thread);
  expect(harnessPrefix(prompt, []).prefixHash).toBe(before.prefixHash);
  expect(prompt).not.toContain("Prefers metric units");
});

test("external desks outside WORK_ROOT store memory under WORK_ROOT instead of polluting the external folder", () => {
  const externalRepo = join(scratch, "external-repo");
  mkdirSync(externalRepo, { recursive: true });
  const externalBot: Bot = db.saveBot({
    ...chief,
    id: crypto.randomUUID(),
    name: "RepoBot",
    cwd: externalRepo,
  });

  const dir = ensureBotMemory(externalBot);
  expect(dir).toBe(join(WORK_ROOT, "memory", externalBot.id));
  expect(botMemoryDir(externalBot)).toBe(dir);
  expect(existsSync(join(externalRepo, "MEMORY.md"))).toBe(false);
  expect(existsSync(join(externalRepo, "notes"))).toBe(false);
  expect(existsSync(join(dir, "MEMORY.md"))).toBe(true);
  expect(statSync(join(dir, "notes")).isDirectory()).toBe(true);

  const prompt = systemPrompt(externalBot, db.createThread("direct", [externalBot.id], ""));
  expect(prompt).toContain(`${dir}/MEMORY.md`);
  expect(prompt).toContain(`${dir}/notes/YYYY-MM-DD.md`);
});

test("a blocked notes path during a turn records a recoverable error instead of crashing", async () => {
  const blockedCwd = join(WORK_ROOT, `memory-blocked-${crypto.randomUUID()}`);
  mkdirSync(blockedCwd, { recursive: true });
  writeFileSync(join(blockedCwd, "notes"), "not a directory");
  const blockedBot: Bot = db.saveBot({
    ...chief,
    id: crypto.randomUUID(),
    name: "Blocked",
    cwd: blockedCwd,
  });
  const thread = db.createThread("direct", [blockedBot.id], "Blocked");
  await postUserMessage(thread.id, [{ type: "text", text: "hello" }]);
  for (let i = 0; i < 100 && isBusy(thread.id, blockedBot.id); i++) await Bun.sleep(10);
  const reply = db.listMessages(thread.id).find((m) => m.author === "bot");
  expect(reply?.status).toBe("error");
  expect(reply?.parts.some((p) => p.type === "text" && /EEXIST|notes/i.test(p.text))).toBe(true);
});
