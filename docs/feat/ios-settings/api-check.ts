import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { plugin, type Subprocess } from "bun";
import { LIMITS_PROVIDERS, percentLeft, timeSpan } from "../../../shared/limits";
import type { Device, HostInfo, PairingLink, ProviderLimits } from "../../../shared/types";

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

type Held = { call: string; answer(): void; lose(): void };

const sent: string[] = [];
const answers: string[] = [];
const alerts: { title: string; text: string }[] = [];
let holds = (_call: string) => false;
let loses = (_call: string) => false;
let refuses = (_call: string) => false;
let held: Held[] = [];
let socket: WebSocket;

async function phoneFetch(url: string, init: RequestInit) {
  const { host, port: at, pathname, search } = new URL(url);
  const call = `${init.method ?? "GET"} ${pathname}${search}`;
  const headers = { ...(init.headers as Record<string, string>), Host: host };
  sent.push(call);
  if (loses(call)) throw new Error("fetch failed: the connection was lost");
  if (refuses(call)) return Response.json({ error: "The PC said no." }, { status: 500 });
  const waits = at === String(port) && holds(call);
  const res = await fetch(url.replace(pcName, "127.0.0.1"), { ...init, headers }).catch(() => null);
  const arrives = !waits || (await new Promise<boolean>((resolve) => held.push({ call, answer: () => resolve(true), lose: () => resolve(false) })));
  if (!res || !arrives) throw new Error("fetch failed: the connection was lost");
  answers.push(`${call} ${res.status}`);
  return res;
}

const Socket = WebSocket;
Object.assign(globalThis, {
  WebSocket: function (url: string, _protocols: null, { headers }: { headers: Record<string, string> }) {
    return (socket = new Socket(url.replace(pcName, "127.0.0.1"), { headers: { ...headers, Host: new URL(url).host } }));
  },
});

const native: Record<string, object> = {
  expo: { uuid: { v4: () => crypto.randomUUID() } },
  "expo/fetch": { fetch: phoneFetch },
  "expo-constants": { default: { expoConfig: { version: "0.1.0" } } },
  "expo-file-system": { File: class {}, Directory: class {}, Paths: {} },
  "expo-network": { getNetworkStateAsync: async () => ({ isConnected: true }), addNetworkStateListener: () => null },
  "expo-router": { useFocusEffect: () => null },
  "expo-secure-store": { setItemAsync: async () => null, getItemAsync: async () => null, deleteItemAsync: async () => null },
  "react-native": { Alert: { alert: (title: string, text: string) => alerts.push({ title, text }) }, AppState: { addEventListener: () => null }, Platform: { Version: "26.2" }, Share: {} },
};
plugin({
  name: "the iPhone's own modules",
  setup: (build) => {
    for (const [name, exports] of Object.entries(native)) build.module(name, () => ({ exports, loader: "object" }));
  },
});

const { disconnect, pair } = await import("../../../mobile/src/connection");
const { unreachable } = await import("../../../mobile/src/loading");
const { limitsProviders, openSettings, refreshSettings, removeDevice, useSettings } = await import("../../../mobile/src/settings");
const { useStore } = await import("../../../mobile/src/store");

const problems = new Set<string>();
useSettings.subscribe((s) => Object.values(s).forEach((part) => typeof part === "object" && part.problem && problems.add(part.problem)));

const servers = new Map<number, Subprocess>();

async function startServer(at = port) {
  const folder = join(scratch, String(at));
  const workRoot = join(folder, "work");
  mkdirSync(folder, { recursive: true });
  const server = Bun.spawn(["bun", "server/index.ts"], {
    cwd: root,
    env: {
      HOME: folder,
      PATH: `${standIns}:${dirname(process.execPath)}:/usr/bin:/bin`,
      FABS_HOST: "127.0.0.1",
      FABS_PORT: String(at),
      FABS_DATA_DIR: join(folder, "data"),
      FABS_WORK_ROOT: workRoot,
      CLAUDE_CONFIG_DIR: join(folder, "claude"),
      FABS_E2E_TAILNET_NAME: pcName,
      FABS_E2E_TAILNET_IP: "100.64.0.10",
    },
    stdout: Bun.file(join(folder, "server.log")),
    stderr: "inherit",
  });
  servers.set(at, server);
  await until("the server", async () => {
    if (server.exitCode !== null || server.signalCode !== null) throw new Error(`the server this run started stopped, maybe another server already uses port ${at}`);
    const answer = await fetch(`http://127.0.0.1:${at}/api/host`).catch(() => null);
    if (!answer) return false;
    const host = answer.ok ? ((await answer.json().catch(() => null)) as HostInfo | null) : null;
    if (host?.workRoot !== workRoot) throw new Error(`a server this run didn't start answers on port ${at}`);
    return true;
  });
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

async function connected() {
  await until("the app to connect", () => useStore.getState().connection === "connected");
}

async function drop() {
  socket.close();
  await until("the app to notice", () => useStore.getState().connection !== "connected");
}

const pairPhone = async (at = port) => {
  await pair((await pc<PairingLink>("/api/pairing-links", "POST", undefined, at)).url);
  await connected();
};

function hold(which: (call: string) => boolean) {
  holds = which;
  held = [];
}

function letGo() {
  holds = () => false;
  return held.splice(0);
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
const listed = () => (page().devices.data ?? []).map((d) => d.id).join();
const deviceIds = async (at = port) => (await pc<Device[]>("/api/devices", "GET", undefined, at)).map((d) => d.id).join();
const describe = (limits: ProviderLimits) => limits.windows.map((w) => `${w.label} ${percentLeft(w.usedPercent)}% left, resets in ${timeSpan(w.resetsAt! - Date.now())}`).join("; ");

try {
  await startServer();
  await setProviders();
  await pairPhone();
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
  const reason = () => unreachable(useStore.getState());
  check(reason() === "Can't reach your PC. Check that Tailscale is on." && !!page().devices.data, "pulling down keeps the last list and gives the app's usual reason");
  close();
  close = openSettings();
  check(!!reason() && !page().devices.data && !page().providers.data, "opening the page now has nothing old to show, only the reason");
  await removeDevice(laptop);
  check(alerts.length === 1 && alerts[0]!.title === "Couldn't remove Firefox on Linux", `removing a device says it didn't work: "${alerts[0]?.text}"`);
  await startServer();
  await loaded();
  check(shown() === "claude" && !page().devices.problem, "the open page loads by itself once the PC is back");

  console.log("\n# This iPhone removed on the PC");
  const mine = page().devices.data!.find((d) => d.current)!;
  await pc(`/api/devices/${mine.id}`, "DELETE");
  await until("the connect screen", () => useStore.getState().phase === "unpaired");
  check(useStore.getState().notice!.startsWith("This iPhone was removed on your PC."), `the app goes back to the connect screen: "${useStore.getState().notice}"`);
  close();
  await pairPhone();
  const again = (await pc<Device[]>("/api/devices")).find((d) => d.label === "App on iPhone")!;
  close = openSettings();
  await loaded();
  await Promise.all([pc(`/api/devices/${again.id}`, "DELETE"), refreshSettings()]);
  await until("the connect screen", () => useStore.getState().phase === "unpaired");
  check(alerts.length === 1, "being removed in the middle of a refresh ends the same way, with no error on top");
  close();

  console.log("\n# The connection drops while the page loads");
  await pairPhone();
  hold((call) => call.includes("claude/limits") || call.includes("/api/devices"));
  close = openSettings();
  await until("the requests", () => held.length === 2);
  await drop();
  problems.clear();
  const [lostLimits, oldList] = letGo().sort((a, b) => b.call.length - a.call.length);
  lostLimits!.lose();
  await Bun.sleep(50);
  check(!problems.size, "a limits request lost with the connection leaves no error on the page");
  await pairLaptop();
  await connected();
  await loaded();
  const onPc = await deviceIds();
  check(shown() === "claude" && listed() === onPc, "the page loads again by itself once the PC is back");
  oldList!.answer();
  await Bun.sleep(50);
  check(listed() === onPc, "the device list asked for before the drop changes nothing when it arrives late");
  hold((call) => call === "GET /api/providers?refresh=1");
  void refreshSettings();
  await until("the request", () => held.length === 1);
  await drop();
  const [oldProviders] = letGo();
  await connected();
  await until("the refresh to end", () => !page().refreshing);
  const before = sent.length;
  oldProviders!.answer();
  await Bun.sleep(50);
  check(sent.length === before, "a provider list from before the drop asks for no limits any more");

  console.log("\n# The connection drops during a pull");
  const checkedAt = page().claude.data!.checkedAt;
  hold((call) => call.includes("refresh=1"));
  void refreshSettings();
  await until("the request", () => held.length === 1);
  await drop();
  check(page().refreshing, "the spinner stays while the app reconnects");
  const dead = letGo();
  await connected();
  await until("the refresh to end", () => !page().refreshing);
  check(page().claude.data!.checkedAt > checkedAt, "once it's connected the PC checks again, and the spinner ends without waiting for the lost requests");
  dead.forEach((h) => h.lose());
  await Bun.sleep(50);
  check(!page().providers.problem && !page().claude.problem, "the lost requests leave no error");

  console.log("\n# Pulling down while the PC is slow to answer the reconnect");
  const lastCheck = page().claude.data!.checkedAt;
  problems.clear();
  hold((call) => call === "GET /api/host");
  loses = (call) => call !== "GET /api/host";
  await drop();
  void refreshSettings();
  await Bun.sleep(50);
  check(page().refreshing && !problems.size, "the pull stays pending, with no error during the reconnect");
  loses = () => false;
  letGo().forEach((h) => h.answer());
  await connected();
  await until("the refresh to end", () => !page().refreshing);
  check(page().claude.data!.checkedAt > lastCheck, "once it's connected the PC checks again");

  console.log("\n# A device is paired while a pull waits for the device list");
  hold((call) => call === "GET /api/devices" && !held.length);
  void refreshSettings();
  await until("the request", () => held.length === 1);
  await pairLaptop();
  await until("the new device", async () => listed() === (await deviceIds()));
  const freed = await until("the refresh to end", () => !page().refreshing).then(() => true, () => false);
  check(freed, "the older request doesn't hold the spinner");
  letGo().forEach((h) => h.answer());

  console.log("\n# The PC's answer to Remove gets lost");
  const isRemove = (call: string) => call.startsWith("DELETE");
  const tries = ({ id }: Device) => sent.filter((call) => call === `DELETE /api/devices/${id}`).length;
  const onPage = ({ id }: Device) => listed().includes(id);
  const stillOnPc = async ({ id }: Device) => (await deviceIds()).includes(id);
  const other = async () => {
    if (!page().devices.data!.some((d) => !d.current)) await pairLaptop();
    await until("the other device", () => page().devices.data!.some((d) => !d.current));
    return page().devices.data!.find((d) => !d.current)!;
  };
  const remove = async (target: Device) => {
    const from = alerts.length;
    await removeDevice(target);
    loses = refuses = () => false;
    return alerts.slice(from).map(({ title, text }) => `${title}: ${text}`).join();
  };
  const holdAnswer = async (target: Device) => {
    hold(isRemove);
    const said = remove(target);
    await until("the removal", async () => held.length === 1 && !(await stillOnPc(target)));
    return { said, lose: () => letGo().forEach((h) => h.lose()) };
  };

  let device = await other();
  loses = (call) => isRemove(call) && tries(device) === 1;
  check((await remove(device)) === "" && tries(device) === 2 && !(await stillOnPc(device)) && !onPage(device), "the first request never reached the PC: the app sends it again, and the device is gone");

  device = await other();
  loses = (call) => call === "GET /api/devices";
  let answer = await holdAnswer(device);
  await until("the live list to fail", () => !!page().devices.problem);
  const stale = onPage(device);
  answer.lose();
  check(stale && (await answer.said) === "" && tries(device) === 2 && !onPage(device), "the PC removed it, and the live list fails too: the second answer takes the row away, with no message");

  device = await other();
  answer = await holdAnswer(device);
  await until("the live list", () => !onPage(device));
  close();
  answer.lose();
  check((await answer.said) === "" && !page().devices.data, "Back before the answer gets lost: no message on the next screen");
  close = openSettings();
  await loaded();

  device = await other();
  loses = isRemove;
  const unsure = await remove(device);
  check(unsure.startsWith("Couldn't confirm that Firefox on Linux was removed: ") && tries(device) === 2 && onPage(device), `the second answer gets lost too: "${unsure}"`);

  loses = (call) => isRemove(call) && tries(device) === 3;
  refuses = isRemove;
  const refused = await remove(device);
  check(refused === "Couldn't remove Firefox on Linux: The PC said no." && tries(device) === 4 && onPage(device), `the PC says no to the second one: "${refused}"`);
  refuses = isRemove;
  check((await remove(device)) === refused && tries(device) === 5, "the PC says no right away: the same message, and the app doesn't ask again");

  answer = await holdAnswer(device);
  await drop();
  answer.lose();
  check((await answer.said) === unsure && tries(device) === 6, "the connection drops before the second try: nothing more goes out, and the app can't confirm it");
  await connected();
  await loaded();
  check(!onPage(device), "the list is right again once the PC is back");

  device = await other();
  answer = await holdAnswer(device);
  holds = () => false;
  await disconnect();
  answer.lose();
  check((await answer.said) === "" && tries(device) === 1, "disconnected in between: nothing more goes out, and there is no message");
  await pairPhone();
  await loaded();

  device = await other();
  answer = await holdAnswer(device);
  socket.onclose = null;
  await pc(`/api/devices/${page().devices.data!.find((d) => d.current)!.id}`, "DELETE");
  answer.lose();
  check((await answer.said) === "" && answers.includes(`DELETE /api/devices/${device.id} 401`), "this iPhone is removed in between: the second answer is 401, and there is no message");
  await until("the connect screen", () => useStore.getState().phase === "unpaired");
  await pairPhone();
  await loaded();

  console.log("\n# A device list from before Remove arrives after it");
  const isList = (call: string) => call === "GET /api/devices";
  for (const retried of [false, true]) {
    device = await other();
    const deliver = socket.onmessage!;
    const updates: MessageEvent[] = [];
    socket.onmessage = (update) => void updates.push(update);
    hold((call) => (isList(call) && !held.length) || (retried && isRemove(call) && tries(device) === 1));
    void refreshSettings();
    await until("the older list", () => held.length === 1);
    loses = isList;
    const removed = remove(device);
    if (retried) {
      await until("the removal", () => held.length === 2);
      held.pop()!.lose();
    }
    await removed;
    const left = !onPage(device);
    letGo().forEach((h) => h.answer());
    await Bun.sleep(50);
    const stayedAway = !onPage(device);
    loses = isList;
    socket.onmessage = deliver;
    updates.forEach((update) => deliver.call(socket, update));
    await until("the live list to fail", () => !!page().devices.problem);
    loses = () => false;
    check(left && stayedAway && !onPage(device) && tries(device) === (retried ? 2 : 1), `removed with ${retried ? "404 on the second try" : "200"}: the row stays away, also when every newer list fails`);
    await refreshSettings();
    await until("the right list", async () => listed() === (await deviceIds()));
  }

  console.log("\n# Remove while the app reconnects");
  const spare = await other();
  const shownAlerts = alerts.length;
  await drop();
  await removeDevice(spare);
  check(!tries(spare) && alerts.length === shownAlerts + 1, `nothing goes to the PC, and the app says so: "${alerts.at(-1)?.text}"`);
  await connected();
  await removeDevice(spare);
  check(tries(spare) === 1 && !(await stillOnPc(spare)) && !onPage(spare), "once it's connected, Remove works");

  console.log("\n# Disconnecting while the page loads, then pairing again");
  const quiet = alerts.length;
  hold(() => true);
  void refreshSettings();
  await until("the requests", () => held.length >= 2);
  const first = listed();
  holds = () => false;
  await disconnect();
  check(!page().devices.data && !page().providers.data && !page().refreshing, "disconnecting empties the page at once");
  await pairPhone();
  await loaded();
  letGo().forEach((h) => h.answer());
  await Bun.sleep(50);
  check(listed() !== first && listed() === (await deviceIds()), "the page shows this pairing's list, also after the first pairing's late answers");

  console.log("\n# Another device removes this iPhone while the page loads");
  problems.clear();
  hold((call) => call.startsWith("GET /api/providers"));
  void refreshSettings();
  await until("the request", () => held.length === 1);
  await pc(`/api/devices/${page().devices.data!.find((d) => d.current)!.id}`, "DELETE");
  await until("the connect screen", () => useStore.getState().phase === "unpaired");
  letGo().forEach((h) => h.answer());
  await Bun.sleep(50);
  check(!page().devices.data && !page().providers.data && !page().refreshing, "the page is empty and stays empty after the late answer");
  check(!problems.size && alerts.length === quiet, `there is no error on the way out${problems.size ? `, but the page said "${[...problems].join()}"` : ""}`);
  close();

  console.log("\n# Another PC is paired while the first one is still answering");
  await startServer(port + 1);
  await setProviders(port + 1);
  await pairPhone();
  close = openSettings();
  await loaded();
  await pairLaptop();
  await until("the new device", () => devices().includes("Firefox on Linux"));
  const old = page().devices.data!.find((d) => !d.current)!;
  hold(() => true);
  const alertsBefore = alerts.length;
  const waiting = [refreshSettings(), removeDevice(old)];
  await until("the requests", () => held.length >= 3);
  await disconnect();
  check(!page().devices.data && !page().providers.data && !page().claude.data, "disconnecting empties the page at once");
  await pairPhone(port + 1);
  await loaded();
  for (const h of letGo()) h.call.startsWith("DELETE") ? h.lose() : h.answer();
  await Promise.all(waiting);
  check(listed() === (await deviceIds(port + 1)) && shown() === "claude,agy", "the first PC's late answers change nothing: the page shows the second PC's devices and providers");
  check(alerts.length === alertsBefore, "a removal that fails on the first PC shows no error on the second");
} catch (e) {
  check(false, (e as Error).message);
} finally {
  await Promise.all([stopServer(), stopServer(port + 1)]);
  rmSync(scratch, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(Number(failures > 0));
