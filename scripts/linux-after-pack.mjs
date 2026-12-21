import { Resvg } from "@resvg/resvg-js";
import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export default function afterPack({ electronPlatformName, appOutDir, packager }) {
  if (electronPlatformName !== "linux") return;
  const root = packager.projectDir;
  const app = join(appOutDir, "resources/app");
  const read = (file) => readFileSync(join(root, file), "utf8");
  const pkg = JSON.parse(read("package.json"));
  const bun = execFileSync("bun", ["--print", "process.execPath"], { encoding: "utf8" }).trim();

  for (const dir of ["server", "shared"]) {
    cpSync(join(root, dir), join(app, dir), { recursive: true, filter: (path) => !path.endsWith(".test.ts") });
  }
  writeFileSync(join(app, "package.json"), JSON.stringify({ ...pkg, main: "bootstrap.cjs" }, null, 2));
  copyFileSync(join(root, "bun.lock"), join(app, "bun.lock"));
  execFileSync(bun, ["install", "--production", "--frozen-lockfile"], { cwd: app, stdio: "inherit" });
  copyFileSync(join(root, "desktop/linux/bootstrap.cjs"), join(app, "bootstrap.cjs"));
  writeFileSync(join(app, "icon.png"), new Resvg(read("assets/icon.svg"), { fitTo: { mode: "width", value: 512 } }).render().asPng());

  mkdirSync(join(appOutDir, "usr/bin"), { recursive: true });
  copyFileSync(bun, join(appOutDir, "usr/bin/bun"));
  renameSync(join(appOutDir, "fabs-bot"), join(appOutDir, "fabs-bot-app"));
  copyFileSync(join(root, "desktop/linux/fabs-bot"), join(appOutDir, "fabs-bot"));
  copyFileSync(join(root, "desktop/linux/launch.mjs"), join(appOutDir, "launch.mjs"));
  const info = {
    version: pkg.version,
    commit: execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
    electron: JSON.parse(read("node_modules/electron/package.json")).version,
    bun: execFileSync(bun, ["--version"], { encoding: "utf8" }).trim(),
  };
  writeFileSync(join(appOutDir, "build-info.json"), JSON.stringify(info, null, 2));
}
