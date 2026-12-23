import { readdirSync, readFileSync } from "node:fs";
const W = process.argv[2]!;
process.env.FABS_DATA_DIR = `${W}/data`;
process.env.FABS_WORK_ROOT = `${W}/work`;
const computer = await import(`${process.cwd()}/server/computer.ts`);
const work = `${W}/work`;
const mine = () =>
  readdirSync("/proc").flatMap((pid) => {
    try {
      return readFileSync(`/proc/${pid}/environ`, "utf8").includes(`XDG_RUNTIME_DIR=${process.env.XDG_RUNTIME_DIR}/fabs-computer-`) && readFileSync(`/proc/${pid}/environ`, "utf8").includes(W) ? [readFileSync(`/proc/${pid}/comm`, "utf8").trim()] : [];
    } catch {
      return [];
    }
  });
const leftovers = () => `runtime folders ${readdirSync(process.env.XDG_RUNTIME_DIR!).filter((d) => d.startsWith("fabs-computer-")).length}, X sockets ${readdirSync("/tmp/.X11-unix").join(" ")}, session processes ${mine().join(" ") || "none"}`;
await Bun.write(`${work}/.keep`, "");

process.env.FABS_XFWM4 = "/usr/bin/false";
let started = Date.now();
const failed = await computer.openProgram("bot", "true", work).then(() => "ok", (e: any) => `${e.code}: ${e.message}`);
console.log(`FABS_XFWM4=/usr/bin/false: computer_open after ${Date.now() - started} ms: ${failed}`);
console.log(`  state ${computer.computerState("bot").status}; right after: ${leftovers()}`);
await Bun.sleep(1_000);
console.log(`  1 s later: ${leftovers()}`);

delete process.env.FABS_XFWM4;
started = Date.now();
const normal = await computer.openProgram("bot", "echo $DISPLAY > display.txt", work).then((r: any) => `ok, exit ${r.exitCode}`, (e: any) => `${e.code}: ${e.message}`);
console.log(`normal start: computer_open after ${Date.now() - started} ms: ${normal}, display ${readFileSync(`${work}/display.txt`, "utf8").trim()}, state ${computer.computerState("bot").status}`);
await computer.closeComputer("bot");
await Bun.sleep(300);
console.log(`  after computer_close: ${leftovers()}`);
process.exit(0);
