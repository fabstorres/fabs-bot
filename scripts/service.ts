/**
 * Keep Fabs Bot running on an always-on Linux PC with no screen: a systemd user service.
 *
 *   bun run service install     # writes and starts the service, keeps it running after you log out
 *   bun run service status
 *   bun run service logs        # follow the server log
 *   bun run service restart     # after `git pull`: rebuilds the web app and restarts
 *   bun run service uninstall
 *
 * Options: `--name <unit>` (default fabs-bot), `--no-linger` (don't keep it running after logout),
 * `--print` (show the unit file and change nothing).
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

/** Environment worth carrying into the service: where the CLIs live, and every Fabs Bot setting. */
const KEPT_ENV = /^(PATH|FABS_[A-Z0-9_]+|CLAUDE_CONFIG_DIR|CODEX_HOME|ANTHROPIC_[A-Z0-9_]+|OPENAI_[A-Z0-9_]+)$/;
/** Never written into a unit file, which other local users may be able to read. */
const SECRET_ENV = /(KEY|TOKEN|SECRET|PASSWORD)/;

export type UnitOptions = { repo: string; bun: string; env: Record<string, string | undefined> };

export function serviceEnv(env: Record<string, string | undefined>) {
  const kept: [string, string][] = [];
  const skipped: string[] = [];
  for (const [key, value] of Object.entries(env).sort(([a], [b]) => a.localeCompare(b))) {
    if (value === undefined || !KEPT_ENV.test(key)) continue;
    if (SECRET_ENV.test(key)) skipped.push(key);
    else kept.push([key, value]);
  }
  return { kept, skipped };
}

const quote = (value: string) => `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/%/g, "%%")}"`;

export function unitFile({ repo, bun, env }: UnitOptions) {
  const lines = [
    "[Unit]",
    "Description=Fabs Bot (headless, always on)",
    "Documentation=https://github.com/fabstorres/fabs-bot#always-on-headless-pc",
    "Wants=network-online.target",
    "After=network-online.target",
    "",
    "[Service]",
    "Type=simple",
    `WorkingDirectory=${repo.replace(/%/g, "%%")}`,
    ...serviceEnv(env).kept.map(([k, v]) => `Environment=${quote(`${k}=${v}`)}`),
    `ExecStartPre=${quote(bun)} run build`,
    `ExecStart=${quote(bun)} server/index.ts`,
    // The server turns off Tailscale HTTPS and closes bot screens on SIGTERM, within 5 s.
    "KillSignal=SIGTERM",
    "TimeoutStopSec=20",
    "Restart=on-failure",
    "RestartSec=5",
    "",
    "[Install]",
    "WantedBy=default.target",
    "",
  ];
  return lines.join("\n");
}

function run(cmd: string[], quiet = false) {
  const p = Bun.spawnSync(cmd, { stdio: quiet ? ["ignore", "pipe", "pipe"] : ["inherit", "inherit", "inherit"] });
  return { ok: p.exitCode === 0, out: quiet ? `${p.stdout?.toString() ?? ""}${p.stderr?.toString() ?? ""}`.trim() : "" };
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function main(argv: string[]) {
  const [command = "help", ...rest] = argv;
  const flag = (name: string) => rest.includes(name);
  const nameAt = rest.indexOf("--name");
  const name = (nameAt >= 0 ? rest[nameAt + 1] : undefined) ?? "fabs-bot";
  if (!/^[A-Za-z0-9_.@-]+$/.test(name)) fail(`Not a usable service name: ${name}`);
  const unit = `${name}.service`;
  const unitPath = join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "systemd", "user", unit);
  const repo = resolve(dirname(new URL(import.meta.url).pathname), "..");
  const systemctl = (...args: string[]) => run(["systemctl", "--user", ...args]);

  if (command === "help" || command === "--help") {
    console.log("bun run service install | status | logs | restart | uninstall   [--name <unit>] [--no-linger] [--print]");
    return;
  }
  if (process.platform !== "linux") fail("The service runs on Linux with systemd. On other systems keep `bun run start` running.");
  if (!run(["systemctl", "--user", "--version"], true).ok) fail("systemctl isn't available, so there's no systemd user session to run the service in.");

  switch (command) {
    case "install": {
      const text = unitFile({ repo, bun: process.execPath, env: process.env });
      if (flag("--print")) {
        console.log(text);
        return;
      }
      const { skipped } = serviceEnv(process.env);
      mkdirSync(dirname(unitPath), { recursive: true });
      writeFileSync(unitPath, text, { mode: 0o644 });
      console.log(`wrote ${unitPath}`);
      if (skipped.length) console.log(`left out of the unit file (looks secret): ${skipped.join(", ")}. Set them in Settings → Providers instead.`);
      if (!systemctl("daemon-reload").ok || !systemctl("enable", "--now", unit).ok) fail(`Couldn't start ${unit}. See: bun run service logs`);
      if (!flag("--no-linger")) {
        const user = process.env.USER ?? "";
        const linger = run(["loginctl", "enable-linger", user], true);
        console.log(
          linger.ok
            ? "kept running after you log out, and started at boot (lingering on)"
            : `couldn't turn on lingering (${linger.out || "loginctl failed"}). Run \`sudo loginctl enable-linger ${user}\` so it keeps running after you log out.`,
        );
      }
      console.log(`\n${unit} is running. Next: \`bun run pair\` to pair your phone or laptop.`);
      return;
    }
    case "uninstall": {
      if (!existsSync(unitPath)) fail(`${unit} isn't installed.`);
      systemctl("disable", "--now", unit);
      rmSync(unitPath);
      systemctl("daemon-reload");
      console.log(`removed ${unit}. Your bots, chats and desks are untouched. Lingering is left as it was: \`loginctl disable-linger\` turns it off.`);
      return;
    }
    case "status":
      systemctl("status", "--no-pager", unit);
      return;
    case "restart":
      if (!systemctl("restart", unit).ok) fail(`Couldn't restart ${unit}.`);
      console.log(`restarted ${unit}`);
      return;
    case "logs":
      run(["journalctl", "--user", "-u", unit, "-f", "-n", "100"]);
      return;
    default:
      fail(`Unknown command: ${command}. Try: install, status, logs, restart, uninstall.`);
  }
}

if (import.meta.main) main(process.argv.slice(2));
