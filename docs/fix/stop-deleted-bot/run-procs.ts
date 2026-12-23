import { readdirSync, readFileSync } from "node:fs";

const [dataDir, match = ""] = process.argv.slice(2);
if (!dataDir) throw new Error("usage: bun run-procs.ts <FABS_DATA_DIR> [command substring]");
const read = (pid: string, file: string) => {
  try {
    return readFileSync(`/proc/${pid}/${file}`, "utf8");
  } catch {
    return "";
  }
};
for (const pid of readdirSync("/proc").filter((p) => /^\d+$/.test(p) && Number(p) !== process.pid)) {
  if (!read(pid, "environ").split("\0").includes(`FABS_DATA_DIR=${dataDir}`)) continue;
  const cmd = read(pid, "cmdline").split("\0").join(" ").trim();
  const name = read(pid, "comm").trim();
  if (name === "bun" || !cmd.includes(match)) continue;
  console.log(`${pid} ${name === "sleep" ? cmd : name}`);
}
