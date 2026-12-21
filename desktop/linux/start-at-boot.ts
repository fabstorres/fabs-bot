import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { ready, type Settings } from "./ready";

const service = "fabs-bot.service";
const unitPath = join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "systemd/user", service);
const draftPath = `${unitPath}.new`;
const keptPath = `${unitPath}.before`;
const madeByFabsBot = "[X-Fabs-Bot]";
const lingeringIsOurs = "TurnedOnLingering=yes";
const stillLingers = "Your programs can still run while you're logged out.";
const keptSettings = ["FABS_PORT", "FABS_HOST", "FABS_DATA_DIR", "FABS_WORK_ROOT"];
const user = userInfo().username;

const quote = (value: string) => `"${value.replace(/["\\]/g, "\\$&").replaceAll("%", "%%")}"`;

function settingsIn(unit: string): Settings {
  const lines = unit.matchAll(/^Environment="(\w+)=(.*)"$/gm);
  return Object.fromEntries([...lines].map(([, name, value]) => [name, value!.replaceAll("%%", "%").replace(/\\(["\\])/g, "$1")]));
}

export function unitFile(program: string, env: Settings, turnedOnLingering: boolean) {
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
const loadedUnit = () => systemctl("show", "--property=FragmentPath", "--value", service);

function fail(...lines: string[]): never {
  console.error(lines.filter(Boolean).join("\n"));
  process.exit(1);
}

function refuse(path: string): never {
  fail(`Fabs Bot didn't make the ${service} that's already on this PC, so nothing was changed.`, `Move it away and try again: ${path}`);
}

function ourUnit() {
  const loaded = loadedUnit();
  if (!loaded.ok) fail("Fabs Bot can't start at boot here. It needs systemd, and to be run as yourself, without sudo.", loaded.problem);
  const file = lstatSync(unitPath, { throwIfNoEntry: false });
  const unit = file?.isFile() ? readFileSync(unitPath, "utf8") : null;
  if (file && !unit?.split("\n").includes(madeByFabsBot)) refuse(unitPath);
  if (loaded.output && loaded.output !== unitPath) refuse(loaded.output);
  return unit;
}

function lingers() {
  const answer = run("loginctl", "show-user", user, "--property=Linger", "--value");
  if (answer.ok && ["yes", "no"].includes(answer.output)) return answer.output === "yes";
  fail("Fabs Bot couldn't tell whether this PC lets your programs run while you're logged out, so nothing was changed.", answer.problem);
}

function writeDraft(unit: string) {
  try {
    mkdirSync(dirname(unitPath), { recursive: true });
    rmSync(draftPath, { force: true });
    writeFileSync(draftPath, unit, { mode: 0o600, flag: "wx" });
  } catch (error) {
    fail(`Fabs Bot can't write to ${dirname(unitPath)}, so nothing was changed.`, (error as Error).message);
  }
}

async function serverAnswers(settings: Settings) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (await ready(settings)) return true;
    if (!systemctl("is-active", service).ok) return false;
    await Bun.sleep(200);
  }
  return false;
}

async function whatStopsIt() {
  const since = `--since=@${Math.floor(Date.now() / 1000)}`;
  const reload = systemctl("daemon-reload");
  if (!reload.ok) return `systemd couldn't read the new service.\n${reload.problem}`;
  if (loadedUnit().output !== unitPath) return `systemd doesn't look for services in ${dirname(unitPath)}.`;
  const enable = systemctl("enable", service);
  if (systemctl("is-enabled", service).output !== "enabled") return `systemd couldn't make it start at boot.\n${enable.problem}`;
  const start = systemctl("restart", service);
  if (start.ok && (await serverAnswers(process.env))) return null;
  const log = run("journalctl", "--user", "-u", service, since, "-n", "15", "-o", "cat", "--no-pager").output;
  return `Fabs Bot couldn't start. This is the end of its log:\n${start.problem || log}\nFull log: journalctl --user -u fabs-bot`;
}

async function turnOn() {
  const before = {
    unit: ourUnit(),
    lingering: lingers(),
    enabled: systemctl("is-enabled", service).output === "enabled",
    running: systemctl("is-active", service).ok,
  };
  const alreadyOpen = !before.running && (await ready());
  const lingeringWasOurs = !!before.unit?.split("\n").includes(lingeringIsOurs);
  writeDraft(unitFile(installedProgram(), process.env, !before.lingering || lingeringWasOurs));

  const linger = before.lingering ? null : run("loginctl", "enable-linger", user);
  if (linger?.ok === false) {
    rmSync(draftPath);
    fail(
      "This PC doesn't let your programs run while you're logged out, so nothing was changed.",
      linger.problem,
      `Run this, then --start-at-boot on again: sudo loginctl enable-linger ${user}`,
    );
  }

  console.log("Starting Fabs Bot…");
  if (before.unit !== null) renameSync(unitPath, keptPath);
  renameSync(draftPath, unitPath);
  const problem = await whatStopsIt();
  if (problem) fail(problem, await putBack(before));
  if (before.unit !== null) rmSync(keptPath);
  console.log(
    alreadyOpen
      ? "Fabs Bot now starts by itself when this PC does. It's already open here, so the always-on one takes over when you quit it."
      : "Fabs Bot is running, and starts by itself when this PC does.",
  );
  console.log("To use it from another PC, run it with --pair.\nLog: journalctl --user -u fabs-bot -f");
}

async function putBack(before: { unit: string | null; lingering: boolean; enabled: boolean; running: boolean }) {
  if (!before.enabled) systemctl("disable", service);
  if (!before.running) systemctl("stop", service);
  if (before.unit === null) rmSync(unitPath);
  else renameSync(keptPath, unitPath);
  systemctl("daemon-reload");
  const stuck = before.lingering || run("loginctl", "disable-linger", user).ok ? "" : ` ${stillLingers}`;

  if (before.unit === null) return `Fabs Bot won't start at boot.${stuck || " Everything is as it was before."}`;
  if (!before.running) return `The always-on Fabs Bot you had before is back, and still stopped.${stuck}`;
  systemctl("restart", service);
  return (await serverAnswers(settingsIn(before.unit)))
    ? `The always-on Fabs Bot you had before is running again.${stuck}`
    : `The always-on Fabs Bot you had before is back, but it isn't answering either.${stuck}`;
}

function turnOff() {
  const unit = ourUnit();
  if (unit === null) return console.log("Fabs Bot doesn't start by itself on this PC, so there was nothing to turn off.");
  const stop = systemctl("disable", "--now", service);
  if (!stop.ok) fail("Couldn't stop Fabs Bot, so nothing was removed.", stop.problem);
  rmSync(unitPath);
  systemctl("daemon-reload");
  const linger = unit.split("\n").includes(lingeringIsOurs) ? run("loginctl", "disable-linger", user) : null;
  if (linger?.ok === false) fail(`Fabs Bot no longer starts at boot. ${stillLingers}`, linger.problem);
  console.log("The always-on Fabs Bot stopped, and no longer starts by itself. Your bots, chats and files are still here.");
}

if (import.meta.main) {
  if (process.argv[2] === "on") await turnOn();
  else turnOff();
}
