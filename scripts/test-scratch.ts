import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const scratch = join(tmpdir(), "fabs-t");
mkdirSync(scratch, { recursive: true });
spawnSync("find", [scratch, "-mindepth", "1", "-maxdepth", "1", "-mmin", "+60", "-exec", "rm", "-rf", "{}", "+"]);
process.env.TMPDIR = scratch;
