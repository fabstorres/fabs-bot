import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { ready } from "./ready";

const service = "fabs-bot.service";
const unitPath = join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "systemd/user", service);
const madeByFabsBot = "[X-Fabs-Bot]";
const lingeringIsOurs = "TurnedOnLingering=yes";
const keptSettings = ["FABS_PORT", "FABS_HOST", "FABS_DATA_DIR", "FABS_WORK_ROOT"];
const user = userInfo().username;

const quote = (value: string) => `"${value.replace(/["\\]/g, "\\$&").replaceAll("%", "%%")}"`;

export function unitFile(program: string, env: Record<string, string | undefined>, turnedOnLingering: boolean) {
  const settings = keptSettings.filter((name) => env[name]).map((name) => `Environment=${quote(`${name}=${env[name]}`)}`);
  return `[Unit]
Description=Fabs Bot

[Service]
${settings.map((line) => `${line}\n`).join("")}ExecStart=${quote(program)} --always-on
ExecStopPost=sleep 1
KillMode=mixed
OOMPolicy=continue
Restart=always
RestartSec=5

[Install]
WantedBy=default.target

${madeByFabsBot}
TurnedOnLingering=${turnedOnLingering ? "yes" : "no"}
`;
}

function installedProgram() {
  const root = join(import.meta.dir, "../../../..");
  return (existsSync(join(root, "AppRun")) && process.env.APPIMAGE) || join(root, "fabs-bot");
}

function run(program: string, ...args: string[]) {
  const { status, stdout, stderr } = spawnSync(program, args, { encoding: "utf8" });
  return { ok: status === 0, output: stdout?.trim() ?? "", problem: stderr?.trim() ?? "" };
}

const systemctl = (...args: string[]) => run("systemctl", "--user", ...args);

function fail(...lines: string[]): never {
  console.error(lines.filter(Boolean).join("\n"));
  process.exit(1);
}

function readUnit() {
  if (!lstatSync(unitPath, { throwIfNoEntry: false })) return null;
  const unit = existsSync(unitPath) ? readFileSync(unitPath, "utf8") : "";
  if (!unit.includes(madeByFabsBot)) refuse(unitPath);
  return unit;
}

function refuse(path: string): never {
  fail(`Fabs Bot didn't make the ${service} that's already on this PC, so nothing was changed.`, `Move it away and try again: ${path}`);
}

async function serverAnswers() {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (await ready()) return true;
    if (!systemctl("is-active", service).ok) return false;
    await Bun.sleep(200);
  }
  return false;
}

async function turnOn() {
  const loaded = systemctl("show", "--property=FragmentPath", "--value", service);
  if (!loaded.ok) fail("Fabs Bot can't start at boot here. It needs systemd, and to be run as yourself, without sudo.", loaded.problem);
  const previous = readUnit();
  if (loaded.output && loaded.output !== unitPath) refuse(loaded.output);

  const lingering = run("loginctl", "show-user", user, "--property=Linger", "--value").output === "yes";
  const linger = lingering ? null : run("loginctl", "enable-linger", user);
  if (linger?.ok === false) {
    fail(
      "This PC doesn't let your programs run while you're logged out, so nothing was changed.",
      linger.problem,
      `Run this, then --start-at-boot on again: sudo loginctl enable-linger ${user}`,
    );
  }

  const alreadyOpen = previous === null && (await ready());
  mkdirSync(dirname(unitPath), { recursive: true });
  writeFileSync(unitPath, unitFile(installedProgram(), process.env, !lingering || !!previous?.includes(lingeringIsOurs)), { mode: 0o600 });
  chmodSync(unitPath, 0o600);

  const since = `--since=@${Math.floor(Date.now() / 1000)}`;
  console.log("Starting Fabs Bot…");
  systemctl("daemon-reload");
  systemctl("enable", service);
  const start = systemctl("restart", service);
  if (!start.ok || !(await serverAnswers())) {
    const log = run("journalctl", "--user", "-u", service, since, "-n", "15", "-o", "cat", "--no-pager").output;
    turnOff();
    fail("Fabs Bot couldn't start, so it won't start at boot either. This is the end of its log:", start.problem || log, "Full log: journalctl --user -u fabs-bot");
  }
  console.log(
    alreadyOpen
      ? "Fabs Bot now starts by itself when this PC does. It's already open here, so the always-on one takes over when you quit it."
      : "Fabs Bot is running, and starts by itself when this PC does.",
  );
  console.log("To use it from another PC, run it with --pair.\nLog: journalctl --user -u fabs-bot -f");
}

function turnOff() {
  const unit = readUnit();
  if (unit === null) return false;
  const stop = systemctl("disable", "--now", service);
  if (!stop.ok) fail("Couldn't stop Fabs Bot, so nothing was removed.", stop.problem);
  rmSync(unitPath);
  systemctl("daemon-reload");
  const linger = unit.includes(lingeringIsOurs) ? run("loginctl", "disable-linger", user) : null;
  if (linger?.ok === false) fail("Fabs Bot no longer starts at boot, but your programs can still run while you're logged out.", linger.problem);
  return true;
}

if (import.meta.main) {
  if (process.argv[2] === "on") await turnOn();
  else if (turnOff()) console.log("The always-on Fabs Bot stopped, and no longer starts by itself. Your bots, chats and files are still here.");
  else console.log("Fabs Bot doesn't start by itself on this PC, so there was nothing to turn off.");
}
