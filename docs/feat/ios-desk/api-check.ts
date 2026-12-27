import { mkdirSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { plugin, type Subprocess } from "bun";
import { scheduleLabel } from "../../../shared/routines";
import { closedScreen, screenStatus, shownSurface } from "../../../shared/screens";
import type { Bot, HostInfo, Message, PairingLink, Routine, Thread } from "../../../shared/types";

const root = join(import.meta.dir, "../../..");
const standIns = join(root, "mobile/e2e/stand-ins");
const port = Number(process.env.FABS_CHECK_PORT ?? 4967);
const pcName = "pc.fabs-e2e.ts.net";
const scratch = mkdtempSync(join(tmpdir(), "fabs-desk-"));
const runtime = join(scratch, "run");
mkdirSync(runtime, { mode: 0o700 });

let failures = 0;
const check = (ok: boolean, line: string) => {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${line}`);
};

type Held = { call: string; answer(): void; lose(): void };

const alerts: string[] = [];
const asked: string[] = [];
let holds = (_call: string) => false;
let held: Held[] = [];
let hidesLength = false;
let lastAnswer: { res: Response; signal?: AbortSignal | null };
let socket: WebSocket;
const shared: { name: string; text: string }[] = [];
const sent: string[] = [];
const watching = new Set<string>();
const kept = new Map<string, Blob>();
let mostKept = 0;

async function phoneFetch(url: string, init: RequestInit) {
  const { host, pathname, search } = new URL(url);
  const call = `${init.method ?? "GET"} ${pathname}${search}`;
  asked.push(call);
  const waits = holds(call);
  const res = await fetch(url.replace(pcName, "127.0.0.1"), { ...init, headers: { ...(init.headers as Record<string, string>), Host: host } }).catch(() => null);
  const arrives = !waits || (await new Promise<boolean>((resolve) => held.push({ call, answer: () => resolve(true), lose: () => resolve(false) })));
  if (!res || !arrives) throw new Error("fetch failed: the connection was lost");
  if (hidesLength) res.headers.delete("content-length");
  lastAnswer = { res, signal: init.signal };
  return res;
}

function hold(which: (call: string) => boolean) {
  holds = which;
  held = [];
}

function letGo() {
  holds = () => false;
  return held.splice(0);
}

const Socket = WebSocket;
const nativeBlob = (blob: Blob) => {
  const blobId = crypto.randomUUID();
  kept.set(blobId, blob);
  mostKept = Math.max(mostKept, kept.size);
  return { data: { blobId, offset: 0 }, size: blob.size, close: () => kept.delete(blobId) };
};
const pictureAt = (uri: string) => kept.get(new URL(uri).pathname)!;
Object.assign(globalThis, {
  WebSocket: function (url: string, _protocols: null, { headers }: { headers: Record<string, string> }) {
    const ws = new Socket(url.replace(pcName, "127.0.0.1"), { headers: { ...headers, Host: new URL(url).host } });
    const { pathname } = new URL(url);
    if (pathname === "/ws") return (socket = ws);
    const send = ws.send.bind(ws);
    ws.send = (text) => {
      sent.push(String(text));
      send(text);
    };
    const phone = { get readyState() { return ws.readyState; }, send: ws.send, close: () => ws.close(), onmessage: null as ((e: { data: unknown }) => void) | null, onclose: null as (() => void) | null };
    ws.binaryType = "blob";
    ws.onmessage = ({ data }: { data: unknown }) => phone.onmessage?.({ data: data instanceof Blob ? nativeBlob(data) : data });
    ws.onclose = () => phone.onclose?.();
    ws.addEventListener("open", () => watching.add(pathname));
    ws.addEventListener("close", () => watching.delete(pathname));
    return phone;
  },
});
Object.assign(WebSocket, { OPEN: Socket.OPEN });

class Directory {
  exists = false;
  create() {
    this.exists = true;
  }
  delete() {
    this.exists = false;
  }
}

class File {
  uri: string;
  text = "";
  constructor(_folder: Directory, name: string) {
    this.uri = name;
  }
  write(bytes: Uint8Array) {
    shared.push({ name: this.uri, text: new TextDecoder().decode(bytes) });
  }
}

const app = { currentState: "active", listeners: new Set<(state: string) => void>() };
const setApp = (state: string) => {
  app.currentState = state;
  for (const listener of app.listeners) listener(state);
};

const native: Record<string, object> = {
  expo: { uuid: { v4: () => crypto.randomUUID() } },
  "expo/fetch": { fetch: phoneFetch },
  "expo-constants": { default: { expoConfig: { version: "0.1.0" } } },
  "expo-file-system": { File, Directory, Paths: {} },
  "expo-network": { getNetworkStateAsync: async () => ({ isConnected: true }), addNetworkStateListener: () => null },
  "expo-router": { useFocusEffect: () => null },
  "expo-secure-store": { setItemAsync: async () => null, getItemAsync: async () => null, deleteItemAsync: async () => null },
  "react-native": {
    AccessibilityInfo: { announceForAccessibility: () => null },
    Alert: { alert: (title: string, text: string) => alerts.push(`${title}: ${text}`) },
    AppState: {
      get currentState() {
        return app.currentState;
      },
      addEventListener: (_: string, listener: (state: string) => void) => {
        app.listeners.add(listener);
        return { remove: () => app.listeners.delete(listener) };
      },
    },
    Platform: { Version: "26.2" },
    Share: { share: async () => null },
  },
};
plugin({
  name: "the iPhone's own modules",
  setup: (build) => {
    for (const [name, exports] of Object.entries(native)) build.module(name, () => ({ exports, loader: "object" }));
  },
});

const { disconnect, pair } = await import("../../../mobile/src/connection");
const { createDesk } = await import("../../../mobile/src/desk");
const { createLiveScreen } = await import("../../../mobile/src/live-screen");
const { unreachable } = await import("../../../mobile/src/loading");
const { useStore } = await import("../../../mobile/src/store");

const MOVING = "<title>Moving</title><body><script>let n = 0; setInterval(() => (document.body.textContent = ++n), 50)</script>";
let slowScript: Promise<Response> | null = null;
const page = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: ({ url }) => (url.endsWith("/slow.js") && slowScript) || new Response(`${slowScript ? "<script src=/slow.js></script>" : ""}${MOVING}`, { headers: { "Content-Type": "text/html" } }),
});

let server: Subprocess | null = null;

async function startServer() {
  const workRoot = join(scratch, "work");
  const started = Bun.spawn(["bun", "server/index.ts"], {
    cwd: root,
    env: {
      HOME: scratch,
      PATH: `${standIns}:${dirname(process.execPath)}:/usr/bin:/bin`,
      FABS_HOST: "127.0.0.1",
      FABS_PORT: String(port),
      FABS_DATA_DIR: join(scratch, "data"),
      FABS_WORK_ROOT: workRoot,
      CLAUDE_CONFIG_DIR: join(scratch, "claude"),
      XDG_RUNTIME_DIR: runtime,
      FABS_E2E_TAILNET_NAME: pcName,
      FABS_E2E_TAILNET_IP: "100.64.0.10",
      FABS_E2E_WORK_MS: "0",
      FABS_E2E_PAGE: page.url.href,
      ...(process.env.FABS_CHROMIUM ? { FABS_CHROMIUM: process.env.FABS_CHROMIUM } : {}),
    },
    stdout: Bun.file(join(scratch, "server.log")),
    stderr: "inherit",
  });
  server = started;
  await until("the server", async () => {
    if (started.exitCode !== null || started.signalCode !== null) throw new Error(`the server this run started stopped, maybe another server already uses port ${port}`);
    const host = await fetch(`http://127.0.0.1:${port}/api/host`).then((r) => r.json() as Promise<HostInfo>).catch(() => null);
    if (host && host.workRoot !== workRoot) throw new Error(`a server this run didn't start answers on port ${port}`);
    return host !== null;
  });
}

async function stopServer() {
  server?.kill("SIGTERM");
  await server?.exited;
}

async function until(what: string, test: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 400; i++) {
    if (await test()) return;
    await Bun.sleep(50);
  }
  throw new Error(`timed out waiting for ${what}`);
}

async function pc<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!res.ok) throw new Error(`${method} ${path} answered ${res.status}`);
  return res.json() as Promise<T>;
}

async function say(bot: Bot, text: string) {
  const thread = await pc<Thread>(`/api/bots/${bot.id}/direct`, "POST");
  await pc(`/api/threads/${thread.id}/messages`, "POST", { text });
}

const upgrade = async (token?: string) => {
  const headers = { Host: `${pcName}:${port}`, Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": btoa("sixteen bytes ok") };
  return (await fetch(`http://127.0.0.1:${port}/screen?bot=${bot.id}`, { headers: { ...headers, ...(token ? { Authorization: `Bearer ${token}` } : {}) } })).status;
};

function draw(live: ReturnType<typeof createLiveScreen>) {
  const phone = { on: true, frames: 0, last: "" };
  const show = () => {
    const { frame } = live.usePicture.getState();
    if (!frame || frame.uri === phone.last) return;
    phone.last = frame.uri;
    phone.frames++;
    if (phone.on) setTimeout(() => live.taken(frame, true), 5);
  };
  live.usePicture.subscribe(show);
  return phone;
}

const connected = () => until("the app to connect", () => useStore.getState().connection === "connected");

const pairPhone = async () => {
  await pair((await pc<PairingLink>("/api/pairing-links", "POST")).url);
  await connected();
};

async function drop() {
  socket.close();
  await until("the app to notice", () => useStore.getState().connection !== "connected");
}

let bot: Bot;
try {
  await startServer();
  await pc("/api/providers/claude", "PUT", { binaryPath: join(standIns, "claude") });
  const make = (name: string) => pc<Bot>("/api/bots", "POST", { name, provider: "claude", model: "claude-haiku-5-5" });
  bot = await make("Scout");
  const other = await make("Other");
  await pairPhone();
  const state = () => useStore.getState().screens[bot.id] ?? closedScreen(bot.id);

  console.log("# The live screen");
  const live = createLiveScreen(bot.id, "browser");
  const phone = draw(live);
  let leave = live.watch();
  await until("the screen's connection", () => watching.has("/screen"));
  await Bun.sleep(500);
  check(!phone.frames && screenStatus(state(), Date.now()) === "Asleep", "a bot with nothing open: the PC takes the connection and sends no picture");
  check((await upgrade()) === 401 && (await upgrade("made-up")) === 401, "without a token, or with a made-up one, the PC refuses the connection (401)");
  await say(bot, "Open the page [screen]");
  await until("the first picture", () => phone.frames > 0 && state().title === "Moving");
  const jpeg = Buffer.from(await pictureAt(live.usePicture.getState().frame!.uri).arrayBuffer());
  check(jpeg[0] === 0xff && jpeg[1] === 0xd8, "once its browser is open the first picture arrives by itself, a JPEG");
  check(screenStatus(state(), Date.now()) === "Active", "the caption says Active");
  setApp("background");
  await until("the connection to close", () => !watching.size);
  await Bun.sleep(300);
  const [frames, acks] = [phone.frames, sent.length];
  phone.on = false;
  await Bun.sleep(500);
  check(phone.frames === frames, "in the background the connection closes and no picture arrives");
  setApp("active");
  await until("a new picture", () => phone.frames > frames);
  check(true, "back in front it opens again by itself");
  await Bun.sleep(1500);
  check(phone.frames === frames + 1 && sent.length === acks, "the page keeps moving, but no second picture comes until the first one is drawn");
  phone.on = true;
  live.taken(live.usePicture.getState().frame!, true);
  const since = Date.now();
  await until("more pictures", () => phone.frames >= frames + 40);
  const perSecond = 40_000 / (Date.now() - since);
  check(sent.length <= phone.frames && new Set(sent).size === 1 && sent[0] === '{"type":"ack"}', "then each drawn picture asks for one more, and the phone never sends anything else");
  check(perSecond > 6 && perSecond <= 11, `the page moves 20 times a second, and the phone takes about ${Math.round(perSecond)} pictures a second`);
  check(mostKept <= 2, `after more than 40 pictures the phone never held more than ${mostKept} at once`);

  console.log("\n# The bot's browser closes and opens again");
  await say(bot, "Close it [close]");
  await until("the browser to close", () => state().status === "closed");
  const script = Promise.withResolvers<Response>();
  slowScript = script.promise;
  await say(bot, "Open the page [screen]");
  await until("the page to load", () => state().status === "loading");
  const newcomer = createLiveScreen(bot.id, "browser");
  const second = draw(newcomer);
  const leaveSecond = newcomer.watch();
  const drawn = phone.frames;
  await Bun.sleep(1000);
  check(!live.usePicture.getState().frame && !second.frames, "while the new page still loads, neither this phone nor a second one shows the picture of the closed browser");
  script.resolve(new Response(""));
  await until("new pictures", () => phone.frames > drawn + 3 && second.frames > 3);
  slowScript = null;
  check(live.usePicture.getState().live, "once the page is there, both get its moving picture");
  leaveSecond();

  console.log("\n# Files");
  mkdirSync(join(bot.cwd, "notes & plans/older"), { recursive: true });
  writeFileSync(join(bot.cwd, "notes & plans/Résumé #1.md"), "Hello from the desk");
  writeFileSync(join(bot.cwd, "today.md"), "Today");
  const desk = createDesk(bot.id);
  const contents = desk.useContents.getState;
  const names = () => (contents().files.data?.entries ?? []).map((e) => e.name).join(", ");
  let close = desk.show();
  await until("the files", () => !!contents().files.data && !!contents().routines.data);
  check(names().includes("notes & plans") && names().includes("today.md"), `the desk lists its files: ${names()}`);
  const folder = contents().files.data!.entries.find((e) => e.name === "notes & plans")!;
  await desk.openFolder(folder.path, folder.name);
  check(names() === "older, Résumé #1.md", `a folder opens in place: ${names()}`);
  const file = contents().files.data!.entries[1]!;
  await desk.openFile(file);
  check(shared[0]?.name === file.name && shared[0].text === "Hello from the desk", "a file with an accent and a # in its name reaches the share sheet whole");
  rmSync(join(bot.cwd, file.path));
  await desk.openFile(file);
  check(alerts.at(-1) === "Can't open Résumé #1.md: This file isn't on your PC anymore.", `a missing file: "${alerts.at(-1)}"`);
  check(names() === "older", "and the list loads again without it");
  const video = join(bot.cwd, folder.path, "video.mp4");
  writeFileSync(video, "tiny");
  await desk.refresh();
  const clip = contents().files.data!.entries.find((e) => e.name === "video.mp4")!;
  const notRead = () => !lastAnswer.res.bodyUsed && lastAnswer.signal!.aborted;
  hidesLength = true;
  await desk.openFile(clip);
  hidesLength = false;
  check(notRead() && shared.length === 1, `a file whose size the PC doesn't send isn't read: "${alerts.at(-1)}"`);
  truncateSync(video, 201 * 1024 * 1024);
  await desk.openFile(clip);
  check(notRead() && shared.length === 1, `one that grew to 201 MB since the list loaded isn't read either: "${alerts.at(-1)}"`);
  const older = contents().files.data!.entries[0]!;
  rmSync(join(bot.cwd, folder.path), { recursive: true });
  await desk.openFolder(older.path, older.name);
  check(alerts.at(-1) === "Can't open older: This folder isn't on your PC anymore.", `a missing folder: "${alerts.at(-1)}"`);
  check(contents().files.data!.path === "" && names().includes("today.md"), "and when the open folder is gone as well, the list goes back to the desk");

  console.log("\n# Routines");
  const routine = (botId: string, name: string) => pc<Routine>("/api/routines", "POST", { botId, name, cron: "0 8 * * *", prompt: "Write the brief [now]" });
  const brief = await routine(bot.id, "Morning brief");
  await routine(other.id, "Not mine");
  await desk.refresh();
  const mine = () => contents().routines.data![0]!;
  const onPc = async () => (await pc<Routine[]>("/api/routines")).find((r) => r.id === brief.id)!;
  check(contents().routines.data!.length === 1 && scheduleLabel(mine().cron) === "Every day at 8:00 AM" && !!mine().nextRunAt, "only this bot's routines are listed, with when they run next");
  await desk.switchRoutine(mine(), false);
  check(!mine().enabled && !(await onPc()).enabled, "switched off on the phone, it's off on the PC");
  await desk.switchRoutine(mine(), true);
  check(mine().enabled && (await onPc()).enabled, "and on again");
  check(await desk.runRoutine(mine()), "Run now is taken");
  const ran = async () => {
    const threads = await pc<Thread[]>("/api/threads");
    const messages = await Promise.all(threads.filter((t) => t.memberIds.includes(bot.id)).map((t) => pc<Message[]>(`/api/threads/${t.id}/messages`)));
    return messages.flat().some((m) => JSON.stringify(m.parts).includes("Write the brief"));
  };
  await until("the routine to run", ran);
  check(!!(await onPc()).lastRunAt, "and the bot runs it on the PC");
  const gone = mine();
  await pc(`/api/routines/${brief.id}`, "DELETE");
  await desk.switchRoutine(gone, false);
  check(alerts.at(-1)!.startsWith("Couldn't turn off Morning brief") && !contents().routines.data!.length, "one that was deleted on the PC can't be switched: the phone says so and takes it off the list");
  const lunch = await routine(bot.id, "Lunch");
  await desk.refresh();
  await pc(`/api/routines/${lunch.id}`, "DELETE");
  check(!(await desk.runRoutine(lunch)) && !contents().routines.data!.length, `and one that's gone can't be run: "${alerts.at(-1)}"`);

  console.log("\n# The connection drops for a moment");
  const evening = await routine(bot.id, "Evening brief");
  hold((call) => call.includes("/files?") || call === "GET /api/routines");
  void desk.refresh();
  await until("the requests", () => held.length === 2);
  await drop();
  await until("the screen's connection to close", () => !watching.size);
  check(useStore.getState().connection !== "connected", "the screen's connection ends with it");
  const pictures = phone.frames;
  const [oldFiles, oldRoutines] = letGo().sort((a, b) => b.call.length - a.call.length);
  oldRoutines!.lose();
  await Bun.sleep(50);
  check(!contents().routines.problem && contents().refreshing, "a request lost on the way leaves no error, and the spinner stays");
  writeFileSync(join(bot.cwd, "later.md"), "Later");
  await connected();
  await until("the refresh to end", () => !contents().refreshing);
  check(names().includes("later.md") && mine().name === "Evening brief", "once it's back the lists load again and the spinner ends");
  oldFiles!.answer();
  await Bun.sleep(50);
  check(names().includes("later.md"), "the list asked for before the drop changes nothing when it arrives late");
  await until("a new picture", () => phone.frames > pictures);
  check(watching.has("/screen"), "the screen connects again and shows a new picture");

  writeFileSync(join(bot.cwd, "pulled.md"), "Pulled");
  await drop();
  const beforePull = asked.length;
  await desk.refresh();
  check(contents().refreshing && !asked.slice(beforePull).some((call) => /files|routines/.test(call)), "pulling down while the app reconnects sends nothing yet, and the spinner stays");
  await connected();
  await until("the refresh to end", () => !contents().refreshing);
  check(names().includes("pulled.md"), "once it's back the pull loads the lists");

  const today = contents().files.data!.entries.find((e) => e.name === "today.md")!;
  hold((call) => call.startsWith("PATCH") || call.includes("/file?"));
  const working = [desk.openFile(today), desk.switchRoutine(evening, false)];
  await until("the requests", () => held.length === 2);
  await drop();
  const onTheWay = letGo();
  const before = asked.length;
  await desk.switchRoutine(evening, true);
  const switchAlert = alerts.at(-1);
  check(!(await desk.runRoutine(evening)) && !asked.slice(before).some((call) => /^(PATCH|POST)/.test(call)), `a switch or Run now during the reconnect sends nothing: "${switchAlert}"`);
  await connected();
  onTheWay.forEach((h) => h.answer());
  await Promise.all(working);
  check(shared.at(-1)!.name === "today.md", "a file that was on its way still opens");
  check(!mine().enabled && contents().switching[evening.id] === undefined, "a switch that reached the PC before the drop ends up as the PC has it");

  console.log("\n# The PC goes off with the page open");
  const alertsBefore = alerts.length;
  await stopServer();
  await until("the offline note", () => useStore.getState().offlineShown);
  const { frame, seenAt } = live.usePicture.getState();
  check(!!frame && Date.now() - seenAt! < 10_000 && !watching.size, "the last picture stays, with the moment it was last live, and its connection is closed");
  await desk.refresh();
  check(names().includes("today.md") && unreachable(useStore.getState()) === "Can't reach your PC. Check that Tailscale is on.", "pulling down keeps the last lists and gives the app's usual reason");
  await desk.switchRoutine(mine(), true);
  check(!mine().enabled && contents().switching[evening.id] === undefined && alerts.length === alertsBefore + 1, `a switch that can't be saved goes back: "${alerts.at(-1)}"`);
  writeFileSync(join(bot.cwd, "while-off.md"), "Off");
  await startServer();
  await until("the page to load again", () => names().includes("while-off.md") && !contents().refreshing);
  await until("the screen's connection", () => watching.has("/screen"));
  check(state().status === "closed", "once the PC is back the lists load and the screen connects, all by themselves");

  console.log("\n# The bot's computer");
  leave();
  await until("the connection to close", () => !watching.size);
  check(!kept.size, "leaving the page closes the connection and frees the last picture");
  await say(bot, "Turn on your computer [computer]");
  await until("the computer", () => shownSurface(useStore.getState().computers, bot.id) === "computer");
  const computer = createLiveScreen(bot.id, "computer");
  const desktop = draw(computer);
  leave = computer.watch();
  await until("the computer's picture", () => desktop.frames > 0);
  check(watching.has("/computer") && !watching.has("/screen"), "once the bot's computer is on, the page shows it instead of the browser");
  await say(bot, "Close it [close]");
  await until("the computer to close", () => shownSurface(useStore.getState().computers, bot.id) === "browser");
  await Bun.sleep(200);
  check(!computer.usePicture.getState().frame, "once it's off, its last picture is gone");

  console.log("\n# This iPhone disconnects with the page open");
  const [quiet, opened] = [alerts.length, shared.length];
  hold((call) => call !== "GET /api/host");
  const late = [desk.refresh(), desk.openFile(today), desk.switchRoutine(evening, true), desk.runRoutine(evening)];
  await until("the requests", () => held.length === 5);
  holds = () => false;
  await disconnect();
  await until("the connection to close", () => !watching.size);
  check(!contents().files.data && !contents().routines.data, "the lists empty at once and the screen's connection closes");
  leave();
  close();
  await pairPhone();
  const next = createDesk(bot.id);
  close = next.show();
  await until("the new page", () => !!next.useContents.getState().files.data);
  for (const h of letGo()) h.call.endsWith("/run") ? h.lose() : h.answer();
  await Promise.all(late);
  check(!contents().files.data && !contents().routines.data && alerts.length === quiet && shared.length === opened, "after pairing again, late answers of the first pairing fill no list, open no file and show no error");
  close();
} catch (e) {
  check(false, (e as Error).message);
} finally {
  await stopServer();
  page.stop(true);
  if (failures) console.log(await Bun.file(join(scratch, "server.log")).text());
  rmSync(scratch, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(Number(failures > 0));
