import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { plugin, type Subprocess } from "bun";
import { LIMITS_PROVIDERS, percentLeft, timeSpan } from "../../../shared/limits";
import type { Device, PairingLink, ProviderLimits } from "../../../shared/types";

const root = join(import.meta.dir, "../../..");
const standIns = join(root, "mobile/e2e/stand-ins");
const scripts = join(root, ".claude/skills/verify-fabs-bot/scripts");
const port = Number(process.env.FABS_CHECK_PORT ?? 4947);
const pcName = "pc.fabs-e2e.ts.net";
const scratch = mkdtempSync(join(tmpdir(), "fabs-settings-"));

let failures = 0;
const check = (ok: boolean, line: string) => {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${line}`);
};

const answers: string[] = [];
const alerts: string[] = [];
let late: Promise<void> | null = null;

async function phoneFetch(url: string, init: RequestInit) {
  const { host, port: at } = new URL(url);
  const headers = { ...(init.headers as Record<string, string>), Host: host };
  const res = await fetch(url.replace(pcName, "127.0.0.1"), { ...init, headers }).catch(() => null);
  const waits = late && at === String(port);
  if (waits) await late;
  if (!res || (waits && init.method === "DELETE")) throw new Error("fetch failed: the connection was lost");
  answers.push(`${init.method ?? "GET"} ${url.replace(/^https?:\/\/[^/]+/, "")} ${res.status}`);
  return res;
}

const Socket = WebSocket;
Object.assign(globalThis, {
  WebSocket: function (url: string, _protocols: null, { headers }: { headers: Record<string, string> }) {
    return new Socket(url.replace(pcName, "127.0.0.1"), { headers: { ...headers, Host: new URL(url).host } });
  },
});

const native: Record<string, object> = {
  "expo/fetch": { fetch: phoneFetch },
  "expo-constants": { default: { expoConfig: { version: "0.1.0" } } },
  "expo-file-system": { File: class {}, Directory: class {}, Paths: {} },
  "expo-network": { getNetworkStateAsync: async () => ({ isConnected: true }), addNetworkStateListener: () => null },
  "expo-router": { useFocusEffect: () => null },
  "expo-secure-store": { setItemAsync: async () => null, getItemAsync: async () => null, deleteItemAsync: async () => null },
  "react-native": { Alert: { alert: (title: string) => alerts.push(title) }, AppState: { addEventListener: () => null }, Platform: { Version: "26.2" }, Share: {} },
};
plugin({
  name: "the iPhone's own modules",
  setup: (build) => {
    for (const [name, exports] of Object.entries(native)) build.module(name, () => ({ exports, loader: "object" }));
  },
});

const { disconnect, pair } = await import("../../../mobile/src/connection");
const { limitsProviders, openSettings, refreshSettings, removeDevice, useSettings } = await import("../../../mobile/src/settings");
const { useStore } = await import("../../../mobile/src/store");

const servers = new Map<number, Subprocess>();

async function startServer(at = port) {
  const folder = join(scratch, String(at));
  mkdirSync(folder, { recursive: true });
  const server = Bun.spawn(["bun", "server/index.ts"], {
    cwd: root,
    env: {
      HOME: folder,
      PATH: `${standIns}:${dirname(process.execPath)}:/usr/bin:/bin`,
      FABS_HOST: "127.0.0.1",
      FABS_PORT: String(at),
      FABS_DATA_DIR: join(folder, "data"),
      FABS_WORK_ROOT: join(folder, "work"),
      CLAUDE_CONFIG_DIR: join(folder, "claude"),
      FABS_E2E_TAILNET_NAME: pcName,
      FABS_E2E_TAILNET_IP: "100.64.0.10",
    },
    stdout: Bun.file(join(folder, "server.log")),
    stderr: "inherit",
  });
  servers.set(at, server);
  await until("the server", () => fetch(`http://127.0.0.1:${at}/api/host`).then((r) => r.ok, () => false));
}

async function stopServer(at = port) {
  servers.get(at)?.kill("SIGTERM");
  await servers.get(at)?.exited;
}

async function until(what: string, test: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 200; i++) {
    if (await test()) return;
    await Bun.sleep(100);
  }
  throw new Error(`timed out waiting for ${what}`);
}

async function pc<T>(path: string, method = "GET", body?: unknown, at = port): Promise<T> {
  const res = await fetch(`http://127.0.0.1:${at}${path}`, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!res.ok) throw new Error(`${method} ${path} answered ${res.status}`);
  return res.json() as Promise<T>;
}

async function pairLaptop() {
  const { url } = await pc<PairingLink>("/api/pairing-links", "POST");
  const headers = { Host: `${pcName}:${port}`, "User-Agent": "Firefox/140.0 (X11; Linux x86_64)", "Content-Type": "application/json" };
  await fetch(`http://127.0.0.1:${port}/pair`, { method: "POST", headers, body: JSON.stringify({ code: new URL(url).searchParams.get("code") }) });
}

const setAgy = (settings: object, at = port) => pc("/api/providers/agy", "PUT", settings, at);

async function setProviders(at = port) {
  await pc("/api/providers/claude", "PUT", { binaryPath: join(standIns, "claude") }, at);
  await pc("/api/providers/codex", "PUT", { binaryPath: join(scratch, "missing-codex") }, at);
  await setAgy({ binaryPath: join(scripts, "agy-usage-cli"), env: { FABS_AGY_USAGE: "signed-out" } }, at);
}

const page = () => useSettings.getState();
const shown = () => limitsProviders(page().providers.data ?? []).join();
const loaded = () => until("the page to load", () => !!page().devices.data && !!page().providers.data && limitsProviders(page().providers.data!).every((id) => page()[id].data));
const devices = () => (page().devices.data ?? []).map((d) => `${d.label}${d.current ? " (this iPhone)" : ""}`).join(", ");
const describe = (limits: ProviderLimits) => limits.windows.map((w) => `${w.label} ${percentLeft(w.usedPercent)}% left, resets in ${timeSpan(w.resetsAt! - Date.now())}`).join("; ");

try {
  await startServer();
  await setProviders();
  const { url } = await pc<PairingLink>("/api/pairing-links", "POST");
  await pair(url);
  await until("the app to connect", () => useStore.getState().connection === "connected");
  await pairLaptop();

  console.log("# PC");
  check(/^\d+\.\d+\.\d+/.test(useStore.getState().version ?? ""), "the app knows the PC's Fabs Bot version once it's connected");

  console.log("\n# Usage limits");
  let close = openSettings();
  await loaded();
  const claude = page().claude.data!;
  check(shown() === "claude,agy", "Claude Code and Antigravity CLI are shown; Codex, whose program is missing, is left out");
  check(claude.status === "ok" && describe(claude).startsWith("Session 58% left, resets in 3h 12m; Weekly 29% left, resets in 4d"), `a provider that works: ${claude.plan}, ${describe(claude)}`);
  check(page().agy.data?.status === "unavailable", `a provider that's signed out: "${LIMITS_PROVIDERS.agy.unavailable}"`);
  const missing = await pc<ProviderLimits>("/api/providers/codex/limits");
  check(missing.status === "not-installed", "asked anyway, the PC says a missing provider isn't installed, and the app hides that answer too");
  await setAgy({ env: { FABS_AGY_USAGE: "stopped" } });
  await refreshSettings();
  check(page().claude.data!.checkedAt > claude.checkedAt, "pulling down makes the PC check again");
  check(page().agy.data?.status === "error", `a check that fails: "${page().agy.data?.error}"`);
  await setAgy({ enabled: false });
  await refreshSettings();
  check(shown() === "claude", "a provider turned off on the PC is left out");

  console.log("\n# Paired devices");
  check(devices() === "App on iPhone (this iPhone), Firefox on Linux", `the list: ${devices()}`);
  const laptop = page().devices.data!.find((d) => !d.current)!;
  await removeDevice(laptop);
  check(devices() === "App on iPhone (this iPhone)" && (await pc<Device[]>("/api/devices")).length === 1, "removing the other device takes it off the list and off the PC");
  await removeDevice(laptop);
  check(answers.includes(`DELETE /api/devices/${laptop.id} 404`) && !alerts.length, "removing one that's already gone answers 404 and shows no error");
  await pairLaptop();
  await until("the new device", () => devices().includes("Firefox on Linux"));
  check(true, "a device paired while the page is open shows up by itself");

  console.log("\n# The PC is off");
  await stopServer();
  await until("the offline note", () => useStore.getState().offlineShown);
  await refreshSettings();
  check(page().devices.problem === "Can't reach your PC. Check that Tailscale is on." && !!page().devices.data, "pulling down keeps the last list and gives the app's usual reason");
  close();
  close = openSettings();
  await until("the page to give up", () => !!page().devices.problem && !!page().providers.problem);
  check(!page().devices.data && !page().providers.data, "opening the page now has nothing old to show, only the reason");
  await removeDevice(laptop);
  check(alerts.join() === "Couldn't remove Firefox on Linux", "removing a device says it didn't work");
  await startServer();
  await loaded();
  check(shown() === "claude" && !page().devices.problem, "the open page loads by itself once the PC is back");

  console.log("\n# This iPhone removed on the PC");
  const mine = page().devices.data!.find((d) => d.current)!;
  await pc(`/api/devices/${mine.id}`, "DELETE");
  await until("the connect screen", () => useStore.getState().phase === "unpaired");
  check(useStore.getState().notice!.startsWith("This iPhone was removed on your PC."), `the app goes back to the connect screen: "${useStore.getState().notice}"`);
  close();
  await pair((await pc<PairingLink>("/api/pairing-links", "POST")).url);
  await until("the app to connect", () => useStore.getState().connection === "connected");
  const again = (await pc<Device[]>("/api/devices")).find((d) => d.label === "App on iPhone")!;
  close = openSettings();
  await loaded();
  await Promise.all([pc(`/api/devices/${again.id}`, "DELETE"), refreshSettings()]);
  await until("the connect screen", () => useStore.getState().phase === "unpaired");
  check(alerts.length === 1, "being removed in the middle of a refresh ends the same way, with no error on top");
  close();

  console.log("\n# Another PC is paired while the first one is still answering");
  await startServer(port + 1);
  await setProviders(port + 1);
  await pair((await pc<PairingLink>("/api/pairing-links", "POST")).url);
  await until("the app to connect", () => useStore.getState().connection === "connected");
  close = openSettings();
  await loaded();
  const old = page().devices.data!.find((d) => !d.current)!;
  let answer = () => {};
  late = new Promise((resolve) => (answer = resolve));
  const waiting = [refreshSettings(), removeDevice(old)];
  await disconnect();
  check(Object.values(page()).every((part) => !part.data), "disconnecting empties the page at once");
  await pair((await pc<PairingLink>("/api/pairing-links", "POST", undefined, port + 1)).url);
  await until("the app to connect", () => useStore.getState().connection === "connected");
  await loaded();
  answer();
  await Promise.all(waiting);
  const own = (await pc<Device[]>("/api/devices", "GET", undefined, port + 1)).map((d) => d.id).join();
  check(page().devices.data!.map((d) => d.id).join() === own && shown() === "claude,agy", "the first PC's late answers change nothing: the page shows the second PC's devices and providers");
  check(alerts.length === 1, "a removal that fails on the first PC shows no error on the second");
} catch (e) {
  check(false, (e as Error).message);
} finally {
  await Promise.all([stopServer(), stopServer(port + 1)]);
  rmSync(scratch, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(Number(failures > 0));
