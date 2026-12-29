import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const scratch = mkdtempSync(join(tmpdir(), "fabs-tests-"));
process.env.TMPDIR = scratch;

const deleteWhenDone = 'while kill -0 "$0" 2>/dev/null; do sleep 1; done; rm -rf "$1"';
spawn("sh", ["-c", deleteWhenDone, String(process.pid), scratch], { detached: true, stdio: "ignore" }).unref();
