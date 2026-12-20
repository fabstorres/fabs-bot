import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SHARED_DIR } from "./config";

const USER_TEMPLATE = "# User\n\nPreferences, routines, and facts shared across all bots.\n";
const MEMORY_TEMPLATE = "# Memory\n\nDurable notes and facts for this bot.\n";

function writeIfMissing(path: string, content: string) {
  try {
    writeFileSync(path, content, { flag: "wx" });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
  }
}

export function ensureSharedUserMemory() {
  mkdirSync(SHARED_DIR, { recursive: true });
  writeIfMissing(join(SHARED_DIR, "USER.md"), USER_TEMPLATE);
}

export function ensureBotMemory(cwd: string) {
  mkdirSync(join(cwd, "notes"), { recursive: true });
  writeIfMissing(join(cwd, "MEMORY.md"), MEMORY_TEMPLATE);
}
