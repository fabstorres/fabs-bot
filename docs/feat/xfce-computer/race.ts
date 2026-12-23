import { existsSync, readdirSync, readFileSync } from "node:fs";
const W = process.argv[2]!;
const delay = Number(process.argv[3]);
process.env.FABS_DATA_DIR = `${W}/data`;
process.env.FABS_WORK_ROOT = `${W}/work`;
const computer = await import(`${process.cwd()}/server/computer.ts`);
const { DesktopWindow } = await import(`${process.cwd()}/server/x11-desktop.ts`);
const work = `${W}/work`;
const envOf = (file: string) => Object.fromEntries(readFileSync(`${work}/${file}`, "utf8").trim().split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const ownXwayland = (runtime: string) =>
  readdirSync("/proc").find((pid) => {
    try {
      return readFileSync(`/proc/${pid}/comm`, "utf8") === "Xwayland\n" && readFileSync(`/proc/${pid}/environ`, "utf8").split("\0").includes(`XDG_RUNTIME_DIR=${runtime}`);
    } catch {
      return false;
    }
  });
const result = (p: Promise<unknown>) => p.then(() => "ok", (e: any) => `failed: ${e.code ?? ""} ${e.message}`);

await Bun.write(`${work}/.keep`, "");
await computer.openProgram("bot-1", "env > env-1.txt", work);
const one = envOf("env-1.txt");
process.kill(Number(ownXwayland(one.XDG_RUNTIME_DIR!)), "SIGKILL");
if (delay) await Bun.sleep(delay);
const opening = result(computer.openProgram("bot-2", "env > env-2.txt", work));
const deadline = Date.now() + 10_000;
while ((computer.isComputerOn("bot-1") || existsSync(one.XDG_RUNTIME_DIR!)) && Date.now() < deadline) await Bun.sleep(100);
const bot2Open = await opening;
await Bun.sleep(1_000);
const two = existsSync(`${work}/env-2.txt`) ? envOf("env-2.txt") : {};
const socket = two.DISPLAY ? `/tmp/.X11-unix/X${two.DISPLAY.slice(1)}` : "";
const xauth = two.XDG_RUNTIME_DIR && existsSync(`${two.XDG_RUNTIME_DIR}/xauth`) ? readFileSync(`${two.XDG_RUNTIME_DIR}/xauth`) : null;
const fresh = xauth ? await result(DesktopWindow.open(two.DISPLAY!, 1, 1, new Uint8Array(xauth.subarray(xauth.length - 16))).then((w: any) => w.close())) : "no cookie";
console.log(
  `delay ${delay} ms: bot 1 was ${one.DISPLAY}, bot 2 got ${two.DISPLAY ?? "nothing"}; bot 1 closed: ${!computer.isComputerOn("bot-1")};`,
  `bot 2 computer_open ${bot2Open}; after bot 1's cleanup: bot 2 socket file ${socket && existsSync(socket) ? "present" : "MISSING"},`,
  `fresh connection ${fresh}, screenshot ${await result(computer.screenshot("bot-2"))}, another computer_open ${await result(computer.openProgram("bot-2", "true", work))}`,
);
await computer.closeComputer("bot-2");
await Bun.sleep(300);
process.exit(0);
