import { existsSync, readdirSync, readFileSync } from "node:fs";
const W = process.argv[2]!;
const victim = process.argv[3]!;
process.env.FABS_DATA_DIR = `${W}/data`;
process.env.FABS_WORK_ROOT = `${W}/work`;
const computer = await import(`${process.cwd()}/server/computer.ts`);
const work = `${W}/work`;
const botId = "crash-bot";
const t0 = Date.now();
const at = () => `${((Date.now() - t0) / 1000).toFixed(2)} s`;
const settle = (p: Promise<unknown>, ms: number) => {
  const start = Date.now();
  const took = () => `${Date.now() - start} ms`;
  return Promise.race([
    p.then(() => `ok after ${took()}`, (e: any) => `failed after ${took()}: ${e.code}: ${e.message}`),
    Bun.sleep(ms).then(() => `still pending after ${ms} ms`),
  ]);
};
const sessionOf = (runtime: string) =>
  readdirSync("/proc").filter((p) => /^\d+$/.test(p)).flatMap((pid) => {
    try {
      if (!readFileSync(`/proc/${pid}/environ`, "utf8").split("\0").includes(`XDG_RUNTIME_DIR=${runtime}`)) return [];
      return [{ pid: Number(pid), comm: readFileSync(`/proc/${pid}/comm`, "utf8").trim() }];
    } catch {
      return [];
    }
  });
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

await Bun.write(`${work}/.keep`, "");
console.log("desktop:", computer.desktopKind());
await computer.openProgram(botId, "env > env.txt; sleep 300 & echo $! > sleep.pid", work);
const runtime = readFileSync(`${work}/env.txt`, "utf8").match(/^XDG_RUNTIME_DIR=(.*)$/m)![1]!;
const sleeper = Number(readFileSync(`${work}/sleep.pid`, "utf8"));
const session = sessionOf(runtime);
console.log("session processes:", session.map((p) => p.comm).sort().join(" "));
const target = session.find((p) => p.comm === victim);
if (!target) throw new Error(`no ${victim} in this computer's session`);
const pending = settle(computer.openProgram(botId, "sleep 30", work), 15_000);
await Bun.sleep(300);
process.kill(target.pid, "SIGKILL");
console.log(`${at()} killed ${victim} (pid found through this computer's XDG_RUNTIME_DIR)`);
console.log("  computer_open started before the kill:", await pending);
await Bun.sleep(1_500);
console.log(`${at()} state ${computer.computerState(botId).status}, isComputerOn ${computer.isComputerOn(botId)}`);
console.log("  computer_screenshot after:", await settle(computer.screenshot(botId), 12_000));
console.log("  bot program (sleep 300) still running:", alive(sleeper));
console.log("  old runtime folder exists:", existsSync(runtime), "; processes still in the old session:", sessionOf(runtime).map((p) => p.comm).join(" ") || "none");
console.log("  X sockets:", readdirSync("/tmp/.X11-unix").join(" "));
const again = await settle(computer.openProgram(botId, "env > env2.txt", work), 30_000);
console.log(`${at()} computer_open again: ${again}`);
const runtime2 = readFileSync(`${work}/env2.txt`, "utf8").match(/^XDG_RUNTIME_DIR=(.*)$/m)![1]!;
console.log("  new session is a different one:", runtime2 !== runtime, "; state", computer.computerState(botId).status);
console.log("  computer_screenshot on the new one:", await settle(computer.screenshot(botId), 12_000));
await computer.closeComputer(botId);
await Bun.sleep(500);
console.log(`${at()} closed; new runtime exists: ${existsSync(runtime2)}; processes still in the new session: ${sessionOf(runtime2).map((p) => p.comm).join(" ") || "none"}`);
process.exit(0);
