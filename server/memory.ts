import { mkdirSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import type { Bot } from "../shared/types";
import { SHARED_DIR, WORK_ROOT } from "./config";

const USER_TEMPLATE = "# User\n\nPreferences, routines, and facts shared across all bots.\n";
const MEMORY_TEMPLATE = "# Memory\n\nDurable notes and facts for this bot.\n";

function writeIfMissing(path: string, content: string) {
  try {
    writeFileSync(path, content, { flag: "wx" });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
  }
}

function isInsideWorkRoot(cwd: string): boolean {
  const rel = relative(resolve(WORK_ROOT), resolve(cwd));
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

export function botMemoryDir(bot: Pick<Bot, "id" | "cwd">): string {
  return isInsideWorkRoot(bot.cwd) ? bot.cwd : join(WORK_ROOT, "memory", bot.id);
}

export function ensureSharedUserMemory() {
  mkdirSync(SHARED_DIR, { recursive: true });
  writeIfMissing(join(SHARED_DIR, "USER.md"), USER_TEMPLATE);
}

export function ensureBotMemory(bot: Pick<Bot, "id" | "cwd">): string {
  mkdirSync(bot.cwd, { recursive: true });
  const dir = botMemoryDir(bot);
  mkdirSync(join(dir, "notes"), { recursive: true });
  writeIfMissing(join(dir, "MEMORY.md"), MEMORY_TEMPLATE);
  return dir;
}
