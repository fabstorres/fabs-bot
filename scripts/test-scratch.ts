import { spawnSync } from "node:child_process";
import { lstatSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const user = process.getuid?.() ?? 0;
const scratch = join(tmpdir(), `fabs-t${user}`);
mkdirSync(scratch, { recursive: true, mode: 0o700 });
const found = lstatSync(scratch);
if (!found.isDirectory() || found.uid !== user) throw new Error(`${scratch} isn't a folder of this account. Delete it and run the tests again.`);
spawnSync("find", [scratch, "-mindepth", "1", "-maxdepth", "1", "-mmin", "+60", "-exec", "rm", "-rf", "{}", "+"]);
process.env.TMPDIR = scratch;
