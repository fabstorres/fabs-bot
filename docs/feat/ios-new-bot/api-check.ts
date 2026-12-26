import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { plugin, type Subprocess } from "bun";
import { BOT_TEMPLATES, blankBot } from "../../../shared/templates";
import type { Bot, Message, PairingLink, Thread } from "../../../shared/types";

const root = join(import.meta.dir, "../../..");
const standIns = join(root, "mobile/e2e/stand-ins");
const port = Number(process.env.FABS_CHECK_PORT ?? 4937);
const pcName = "pc.fabs-e2e.ts.net";
const scratch = mkdtempSync(join(tmpdir(), "fabs-new-bot-"));

let failures = 0;
const check = (ok: boolean, line: string) => {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${line}`);
};

const sent: string[] = [];
let beforeAnswer = async () => {};

async function phoneFetch(url: string, init: RequestInit) {
  const { pathname, host } = new URL(url);
  if (init.method === "POST") sent.push(pathname);
  const headers = { ...(init.headers as Record<string, string>), Host: host };
  const res = await fetch(url.replace(pcName, "127.0.0.1"), { ...init, headers }).catch(() => null);
  if (!res) throw new Error("fetch failed: the PC is off");
  if (pathname === "/api/bots") await beforeAnswer();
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
  "expo-router": { router: {}, useFocusEffect: () => null },
  "expo-secure-store": { setItemAsync: async () => null, getItemAsync: async () => null, deleteItemAsync: async () => null },
  "react-native": { Alert: {}, AppState: { currentState: "active", addEventListener: () => null }, Platform: { Version: "26.2" }, Share: {} },
};
plugin({
  name: "the iPhone's own modules",
  setup: (build) => {
    for (const [name, exports] of Object.entries(native)) build.module(name, () => ({ exports, loader: "object" }));
  },
});

const { pair, disconnect, reconnect } = await import("../../../mobile/src/connection");
const { startBot } = await import("../../../mobile/src/chat");
const { useStore } = await import("../../../mobile/src/store");

const servers = new Map<number, Subprocess>();

async function startServer(at = port) {
  const folder = join(scratch, String(at));
  mkdirSync(join(folder, "work"), { recursive: true });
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

async function pc<T>(path: string, method = "GET", at = port): Promise<T> {
  const res = await fetch(`http://127.0.0.1:${at}${path}`, { method });
  if (!res.ok) throw new Error(`${method} ${path} answered ${res.status}`);
  return res.json() as Promise<T>;
}

const named = async (name: string) => (await pc<Bot[]>("/api/bots")).filter((b) => b.name === name);
const botIds = () => new Set(useStore.getState().bots.map((b) => b.id));
const connected = () => until("the app to connect", () => useStore.getState().connection === "connected" && useStore.getState().loaded);
const reasonOf = (start: Promise<string | null>) => start.then(() => "no error", (e: Error) => e.message);

async function checkBot(draft: typeof blankBot, threadId: string | null) {
  const [bot, ...others] = await named(draft.name);
  const thread = (await pc<Thread[]>("/api/threads")).find((t) => t.id === threadId);
  const [greeting] = await pc<Message[]>(`/api/threads/${threadId}/messages`);
  const parts = greeting?.parts ?? [];
  check(!!bot && !others.length, `the PC has one bot named ${draft.name}`);
  check(bot?.shape === draft.shape && bot.color === draft.color, `it is a ${draft.shape} in ${draft.color}`);
  check(bot?.role === draft.role && bot.instructions === draft.instructions && bot.provider === draft.provider, `its role is "${draft.role}", its instructions match and it uses ${draft.provider}`);
  check(thread?.kind === "direct" && thread.memberIds.join() === bot?.id, "the chat that opens is its direct chat");
  check(parts.some((p) => p.type === "text" && p.text.startsWith(`Hey, I'm ${draft.name}.`)) && parts.some((p) => p.type === "question"), `it says hello as ${draft.name} and asks its first question`);
  const { bots, threads } = useStore.getState();
  check(bots.filter((b) => b.id === bot?.id).length === 1 && threads.filter((t) => t.id === threadId).length === 1, "the app's own list has the bot and the chat once");
}

try {
  await startServer();
  const { url } = await pc<PairingLink>("/api/pairing-links", "POST");
  await pair(url);
  await connected();

  console.log("# A suggestion");
  const engineer = { ...blankBot, ...BOT_TEMPLATES.find((t) => t.name === "Engineer")! };
  await checkBot(engineer, await startBot(engineer, botIds()));

  console.log("\n# A made-up bot");
  const helper = { ...blankBot, name: "Garden Helper", shape: "flower" as const, color: "#FF2E93" };
  await checkBot(helper, await startBot(helper, botIds()));

  console.log("\n# The PC's answer gets lost");
  const planner = { ...blankBot, name: "Trip Planner" };
  const before = botIds();
  beforeAnswer = async () => {
    throw new Error("fetch failed: the connection was lost");
  };
  check((await reasonOf(startBot(planner, before))) === "Can't reach your PC. Check that Tailscale is on.", "the screen gets the app's usual reason");
  beforeAnswer = async () => {};
  await until("the bot to show up in the app", () => useStore.getState().bots.some((b) => b.name === planner.name));
  await checkBot(planner, await startBot(planner, before));
  check(sent.filter((path) => path === "/api/bots").length === 3, "trying again opened the bot the PC had already made");

  console.log("\n# The PC says no");
  writeFileSync(join(scratch, String(port), "work/no-room"), "");
  const reason = await reasonOf(startBot({ ...blankBot, name: "No Room" }, botIds()));
  check(reason.startsWith("Could not prepare desk folder"), "the screen gets the PC's own reason");
  check((await named("No Room")).length === 0, "no bot was made");

  console.log("\n# The PC is off");
  await stopServer();
  check((await reasonOf(startBot({ ...blankBot, name: "Late Bot" }, botIds()))) === "Can't reach your PC. Check that Tailscale is on.", "the screen gets the app's usual reason");
  await startServer();
  check((await named("Late Bot")).length === 0, "no bot was made");

  console.log("\n# Another PC is paired while the first one makes the bot");
  await reconnect();
  await connected();
  await startServer(port + 1);
  const other = await pc<PairingLink>("/api/pairing-links", "POST", port + 1);
  beforeAnswer = async () => {
    await disconnect();
    await pair(other.url);
    await connected();
  };
  const directs = () => sent.filter((path) => path.endsWith("/direct")).length;
  const asked = directs();
  check((await startBot({ ...blankBot, name: "Left Behind" }, botIds())) === null, "there is no chat to open");
  check((await named("Left Behind")).length === 1, "the first PC has the bot");
  const { bots, threads } = useStore.getState();
  const ids = (list: { id: string }[]) => list.map((item) => item.id).sort().join();
  const same = ids(bots) === ids(await pc<Bot[]>("/api/bots", "GET", port + 1)) && ids(threads) === ids(await pc<Thread[]>("/api/threads", "GET", port + 1));
  check(same, "the app shows the second PC's own bots and chats, nothing else");
  check(directs() === asked, "the app never asks the second PC for its chat");
  await disconnect();
} finally {
  await Promise.all([stopServer(), stopServer(port + 1)]);
  rmSync(scratch, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(Number(failures > 0));
