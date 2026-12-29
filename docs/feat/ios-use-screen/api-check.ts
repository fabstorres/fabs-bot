import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createConnection, createServer, type Socket as Pipe } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { plugin, type Subprocess } from "bun";
import type { Bot, HostInfo, Message, PairingLink, ScreenSurface, ServerEvent, Thread } from "../../../shared/types";

const root = join(import.meta.dir, "../../..");
const standIns = join(root, "mobile/e2e/stand-ins");
const port = Number(process.env.FABS_CHECK_PORT ?? 4970);
const wirePort = port + 1;
const loopback = `127.0.0.1:${port}`;
const pcName = "pc.fabs-e2e.ts.net";
const scratch = mkdtempSync(join(tmpdir(), "fabs-control-"));
const runtime = join(scratch, "run");
const typedOnComputer = join(scratch, "typed.txt");
mkdirSync(runtime, { mode: 0o700 });

let failures = 0;
const check = (ok: boolean, line: string, found?: unknown) => {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${line}${ok || found === undefined ? "" : ` (${JSON.stringify(found)})`}`);
};

async function comes(test: () => unknown, ms = 10_000) {
  for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(25)) if (await test()) return true;
  return false;
}

async function until(what: string, test: () => unknown, ms = 30_000) {
  if (!(await comes(test, ms))) throw new Error(`timed out waiting for ${what}`);
}

const Socket = WebSocket;
const Form = FormData;
const alerts: string[] = [];
const app = { currentState: "active", listeners: new Set<(state: string) => void>() };
const setApp = (state: string) => {
  app.currentState = state;
  for (const listener of app.listeners) listener(state);
};
let sent: string[] = [];

class PhoneSocket {
  static OPEN = 1;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  readonly #ws: WebSocket;
  constructor(url: string, _protocols: null, { headers }: { headers: Record<string, string> }) {
    this.#ws = new Socket(url.replace(pcName, "127.0.0.1"), { headers: { ...headers, Host: new URL(url).host } });
    this.#ws.binaryType = "blob";
    this.#ws.onopen = () => this.onopen?.();
    this.#ws.onclose = ({ code }) => this.onclose?.({ code });
    this.#ws.onmessage = ({ data }: { data: unknown }) => this.onmessage?.({ data: data instanceof Blob ? { data: { blobId: crypto.randomUUID(), offset: 0 }, size: data.size, close: () => null } : data });
  }
  get readyState() {
    return this.#ws.readyState;
  }
  send(text: string) {
    if (text !== '{"type":"ack"}') sent.push(text);
    this.#ws.send(text);
  }
  close() {
    this.#ws.close();
  }
}

type PhonePhoto = { name: string; type: string; bytes(): Uint8Array<ArrayBuffer> };

class PhoneForm {
  photos: [string, PhonePhoto][] = [];
  append(field: string, photo: PhonePhoto) {
    this.photos.push([field, photo]);
  }
  toForm() {
    const form = new Form();
    for (const [field, photo] of this.photos) form.append(field, new Blob([photo.bytes()], { type: photo.type }), photo.name);
    return form;
  }
}

const phoneFetch = (url: string, init: Omit<RequestInit, "body"> & { body?: string | PhoneForm }) =>
  fetch(url.replace(pcName, "127.0.0.1"), { ...init, body: init.body instanceof PhoneForm ? init.body.toForm() : init.body, headers: { ...(init.headers as Record<string, string>), Host: new URL(url).host } });

Object.assign(globalThis, { WebSocket: PhoneSocket, FormData: PhoneForm });

const native: Record<string, object> = {
  expo: { uuid: { v4: () => crypto.randomUUID() } },
  "expo/fetch": { fetch: phoneFetch },
  "expo-constants": { default: { expoConfig: { version: "0.1.0" } } },
  "expo-file-system": { File: class { constructor(readonly uri: string) {} bytes = async () => new Uint8Array(readFileSync(this.uri)); }, Directory: class { exists = false; }, Paths: {} },
  "expo-network": { getNetworkStateAsync: async () => ({ isConnected: true }), addNetworkStateListener: () => null },
  "expo-router": { router: {}, useFocusEffect: () => null },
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
    Keyboard: {},
    Platform: { Version: "26.2" },
    Settings: { get: () => null, set: () => null },
    Share: {},
  },
};
plugin({
  name: "the iPhone's own modules",
  setup: (build) => {
    for (const [name, exports] of Object.entries(native)) build.module(name, () => ({ exports, loader: "object" }));
  },
});

const { finishHandOver, skipHandOver, uploadPhoto, useChat } = await import("../../../mobile/src/chat");
const { pair } = await import("../../../mobile/src/connection");
const { createFinger, spotOn } = await import("../../../mobile/src/finger");
const { createLiveScreen } = await import("../../../mobile/src/live-screen");
const { EMPTY_WINDOW } = await import("../../../mobile/src/messages");
const { useStore } = await import("../../../mobile/src/store");
const { createTyping, FILLER } = await import("../../../mobile/src/typing");

type FormState = { clicks: number; rightClicks: number; text: string; ordered: string; photo: string; scrolled: boolean };
let form = {} as FormState;
const page = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(req) {
    if (req.method === "POST") form = (await req.json()) as FormState;
    return req.method === "POST" ? Response.json({}) : new Response(Bun.file(join(root, "mobile/e2e/form.html")));
  },
});

const pipes = new Set<Pipe>();
const phones = new Map<Pipe, Pipe>();
const hanging = new Set<Pipe>();
const wire = createServer((phone) => {
  const pc = createConnection(port, "127.0.0.1");
  phones.set(phone, pc);
  for (const [from, to] of [[phone, pc], [pc, phone]] as const) {
    pipes.add(from);
    from.pipe(to);
    from.on("error", () => null);
    from.on("close", () => {
      pipes.delete(from);
      phones.delete(from);
      if (!hanging.has(to)) to.destroy();
    });
  }
}).listen(wirePort, "127.0.0.1");
const cutWire = () => pipes.forEach((pipe) => pipe.destroy());
const switchNetwork = () =>
  phones.forEach((pc, phone) => {
    hanging.add(pc);
    phone.unpipe(pc);
    phone.destroy();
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
      FABS_E2E_FORM: page.url.href,
      FABS_E2E_COMMAND: `xterm -fullscreen -e sh -c 'cat > ${typedOnComputer}'`,
      ...(process.env.FABS_CHROMIUM ? { FABS_CHROMIUM: process.env.FABS_CHROMIUM } : {}),
    },
    stdout: Bun.file(join(scratch, "server.log")),
    stderr: "inherit",
  });
  server = started;
  await until("the server", async () => {
    if (started.exitCode !== null || started.signalCode !== null) throw new Error(`the server this run started stopped, maybe another server already uses port ${port}`);
    const host = await fetch(`http://${loopback}/api/host`).then((r) => r.json() as Promise<HostInfo>).catch(() => null);
    if (host && host.workRoot !== workRoot) throw new Error(`a server this run didn't start answers on port ${port}`);
    return host !== null;
  });
}

async function stopServer() {
  server?.kill("SIGTERM");
  await server?.exited;
}

async function pc<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(`http://${loopback}${path}`, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!res.ok) throw new Error(`${method} ${path} answered ${res.status}`);
  return res.json() as Promise<T>;
}

async function makeBot(name: string) {
  const bot = await pc<Bot>("/api/bots", "POST", { name, provider: "claude", model: "claude-haiku-5-5" });
  return { bot, thread: await pc<Thread>(`/api/bots/${bot.id}/direct`, "POST") };
}

const messagesOf = (thread: Thread) => pc<Message[]>(`/api/threads/${thread.id}/messages`);

async function lastCard(thread: Thread) {
  const cards = (await messagesOf(thread)).flatMap((m) => m.parts.flatMap((p, partIndex) => (p.type === "screen" ? [{ messageId: m.id, partIndex, outcome: p.outcome }] : [])));
  return cards.at(-1);
}

async function askForHandOver(thread: Thread) {
  const before = (await lastCard(thread))?.messageId;
  await pc(`/api/threads/${thread.id}/messages`, "POST", { text: "Order the seeds [handover]" });
  await until("the hand-over card", async () => {
    const card = await lastCard(thread);
    return card && card.messageId !== before && !card.outcome;
  });
  return (await lastCard(thread))!;
}

function openScreen(bot: Bot, surface: ScreenSurface, takeOver: boolean) {
  const live = createLiveScreen(bot.id, surface, takeOver);
  live.usePicture.subscribe(({ frame }) => frame && setTimeout(() => live.taken(frame, true), 5));
  return { live, close: live.watch(), mine: () => live.useControl.getState().mine, chooser: () => live.useControl.getState().chooser };
}

type Live = ReturnType<typeof createLiveScreen>;
type Spot = { x: number; y: number };
const PAGE = { width: 1280, height: 800 };
const UPRIGHT = { width: 393, height: 393 / 1.6 };
const TURNED = { width: 393, height: 393 * 1.6 };

function hand(live: Live) {
  const finger = createFinger(live.send);
  const over = ({ x, y }: Spot, turned: boolean) =>
    turned ? { x: TURNED.width * (1 - y / PAGE.height), y: (TURNED.height * x) / PAGE.width } : { x: (UPRIGHT.width * x) / PAGE.width, y: (UPRIGHT.height * y) / PAGE.height };
  const down = (at: Spot, turned: boolean) => finger.down(over(at, turned), (point) => spotOn(live.pageSize(), turned ? TURNED : UPRIGHT, turned, point));
  return {
    async tap(at: Spot, { turned = true, ms = 30 } = {}) {
      down(at, turned);
      await Bun.sleep(ms);
      finger.up();
    },
    async dragUp({ x, y }: Spot, pixels: number) {
      down({ x, y }, true);
      for (let gone = 0; gone <= pixels; gone += pixels / 20) {
        finger.move(over({ x, y: y - gone }, true));
        await Bun.sleep(8);
      }
      finger.up();
    },
  };
}

const symbols = (text: string) => [...new Intl.Segmenter().segment(text)].map((s) => s.segment);

function keyboard(live: Live) {
  const typing = createTyping(live.send);
  let field = FILLER;
  typing.start();
  const change = (next: string, key?: string) => {
    if (key) typing.key(key);
    field = next;
    typing.change(field);
  };
  return {
    type: (text: string) => symbols(text).forEach((symbol) => change(field + symbol, symbol)),
    paste: (text: string) => change(field + text),
    correct: (from: string, to: string) => change(`${field.slice(0, field.lastIndexOf(from))}${to}${field.slice(field.lastIndexOf(from) + from.length)}`, to),
    backspace: (times: number) => {
      for (let i = 0; i < times; i++) change(symbols(field).slice(0, -1).join(""), "Backspace");
    },
    pasteOverEverything: (text: string) => change(text),
    enter: typing.enter,
  };
}

const onPc = new Map<string, string>();
function followPc() {
  const events = new Socket(`ws://${loopback}/ws`);
  events.onmessage = ({ data }) => {
    const event = JSON.parse(String(data)) as ServerEvent;
    if (event.type === "screen") onPc.set(event.screen.botId, event.screen.controller);
  };
}

const connected = () => until("the app to connect", () => useStore.getState().connection === "connected", 60_000);

const WATER = { x: 320, y: 200 };
const PHOTO = { x: 960, y: 200 };
const FIELD = { x: 320, y: 580 };

async function tapAndType() {
  const { bot, thread } = await makeBot("Gardener");
  const controller = () => useStore.getState().screens[bot.id]?.controller;
  await askForHandOver(thread);

  console.log("# Taking control");
  const other = new Socket(`ws://${loopback}/screen?bot=${bot.id}`);
  other.onopen = () => other.send('{"type":"take"}');
  await until("the PC to have control", () => controller() === "user");
  const { live, close, mine, chooser } = openScreen(bot, "browser", true);
  await until("the app to ask for control", () => sent.length === 1);
  await Bun.sleep(300);
  live.send({ type: "text", text: "nope" });
  check(!mine() && sent.length === 1 && controller() === "user", "opened from the card, the app asks for control by itself; while the PC has it, the app is refused and sends nothing more", sent);
  other.close();
  await until("the PC to give control back", () => controller() === "bot");
  live.take();
  check(await comes(mine), "once it's free again, asking again gets it");

  console.log("\n# Tapping");
  const { tap, dragUp } = hand(live);
  await tap(WATER, { turned: false });
  check(await comes(() => form.clicks === 1), "an upright tap clicks the button under it", form);
  await tap(WATER);
  await tap({ x: 60, y: 60 });
  check(await comes(() => form.clicks === 3), "so does a tap on the turned picture, also near the button's corner", form);
  await tap({ x: 25, y: 25 });
  await tap(WATER, { ms: 700 });
  check((await comes(() => form.rightClicks === 1)) && form.clicks === 3, "a tap just outside the button does nothing, and a long press is one right click", form);
  await dragUp({ x: 900, y: 700 }, 220);
  check((await comes(() => form.scrolled)) && form.clicks === 3, "a drag scrolls the list and clicks nothing", form);

  console.log("\n# Typing");
  await tap(FIELD, { turned: false });
  const keys = keyboard(live);
  const reads = (text: string) => comes(() => form.text === text);
  keys.type("Grüße 👍🏽 an “alle”");
  check(await reads('Grüße 👍🏽 an "alle"'), "umlauts and emoji arrive, and the phone's curly quotes arrive straight", form.text);
  keys.backspace(11);
  check(await reads("Grüße "), "Backspace takes one letter each, and a whole emoji at once", form.text);
  keys.type("teh");
  keys.correct("teh", "the");
  keys.type(" beans");
  check(await reads("Grüße the beans"), "a word the keyboard replaces is neither doubled nor lost", form.text);
  keys.paste(", “new” — 👨‍👩‍👧");
  check(await reads("Grüße the beans, “new” — 👨‍👩‍👧"), "a paste arrives as it is", form.text);
  keys.enter();
  check(await comes(() => form.ordered === "Grüße the beans, “new” — 👨‍👩‍👧"), "Return submits the form", form.ordered);
  keys.backspace(40);
  check(await reads(""), "Backspace works through the whole field and past its start", form.text);
  keys.paste("old");
  await tap(FIELD, { turned: false });
  const again = keyboard(live);
  again.type("a");
  again.pasteOverEverything("seed ");
  check(await reads("oldseed "), "a paste over everything selected in the hidden field erases only what was typed there", form.text);
  again.paste("\u2708\uFE0E");
  await until("the plane", () => form.text === "oldseed \u2708\uFE0E");
  again.backspace(1);
  check(await reads("oldseed "), "one Backspace takes a plain-text symbol and nothing before it", form.text);
  keyboard(live).backspace(20);
  await until("an empty field", () => form.text === "");
  const long = "Wort 😀 ".repeat(2_000);
  keys.paste(long);
  check(await reads(long), `a paste of ${long.length} characters arrives whole`, form.text?.length);

  console.log("\n# The page asks for a file");
  await tap(PHOTO);
  await until("the page's question", chooser);
  check(chooser()!.accept === "image/*" && !chooser()!.multiple, "the app hears that the page wants one picture", chooser());
  live.choose(chooser()!, []);
  await Bun.sleep(300);
  check(!chooser() && !form.photo, "Cancel leaves the page without one", form.photo);
  await tap(PHOTO);
  await until("the page's second question", chooser);
  const asked = chooser()!;
  const photo = join(scratch, "seed.png");
  writeFileSync(photo, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));
  const fileId = await uploadPhoto({ key: "seed", uri: photo, name: "seed.png", type: "image/png", width: 1, height: 1 }, () => chooser() === asked, "gone");
  live.choose(asked, [fileId!]);
  check(await comes(() => form.photo === "seed.png"), "a picture uploaded from the phone lands in the page's field", form.photo);
  close();
}

async function dropAndHandBack() {
  const { bot, thread } = await makeBot("Baker");
  const replaced = await askForHandOver(thread);

  console.log("\n# Losing the connection while in control");
  const { live, close, mine } = openScreen(bot, "browser", true);
  await until("control", mine);
  cutWire();
  check(await comes(() => !mine(), 1_500), "the app stops saying it's in control at once");
  await connected();
  await until("the screen's picture", () => live.usePicture.getState().live);
  await Bun.sleep(300);
  check(!mine() && onPc.get(bot.id) === "bot", "once it's back, the app doesn't take control by itself");
  live.take();
  check(await comes(mine), "asking again gets it");
  await hand(live).tap(WATER);
  check(await comes(() => form.clicks === 1), "taps work again", form);
  setApp("background");
  check(!mine() && (await comes(() => onPc.get(bot.id) === "bot")), "leaving the app gives control back on the PC");
  setApp("active");
  await until("the screen's picture", () => live.usePicture.getState().live);
  await Bun.sleep(300);
  check(!mine() && onPc.get(bot.id) === "bot", "coming back doesn't take it either");

  console.log("\n# Switching networks while in control");
  live.take();
  await until("control", mine);
  switchNetwork();
  await until("the app to notice", () => useStore.getState().connection !== "connected");
  await connected();
  await until("the screen's picture", () => live.usePicture.getState().live);
  const { url } = await pc<PairingLink>("/api/pairing-links", "POST");
  const { token } = await pc<{ token: string }>("/pair", "POST", { code: new URL(url).searchParams.get("code") });
  const tablet = new Socket(`ws://${loopback}/screen?bot=${bot.id}`, { headers: { Authorization: `Bearer ${token}` } });
  const told: string[] = [];
  tablet.onmessage = ({ data }) => typeof data === "string" && told.push(data);
  tablet.onopen = () => tablet.send('{"type":"take"}');
  check((await comes(() => told.includes('{"type":"control","mine":false}'))) && !mine() && onPc.get(bot.id) === "user", "while the phone's old connection hangs on the PC, a second device is refused, and the app takes nothing by itself", told);
  tablet.close();
  live.take();
  const back = await comes(mine);
  hanging.forEach((pipe) => pipe.destroy());
  await Bun.sleep(300);
  check(back && mine() && onPc.get(bot.id) === "user", "asking again gets control back over the new connection, and keeps it when the old one closes");
  await live.release();

  console.log("\n# Handing back");
  const card = await askForHandOver(thread);
  const handBack = async (from?: typeof card) => {
    live.take();
    await until("control", mine);
    const release = (after?: Promise<unknown>) => {
      const confirmed = live.release(after);
      live.take();
      check(!mine() && live.useControl.getState().releasing, "handing back ends control at once, and it can't be taken again before the PC answers");
      return confirmed;
    };
    await finishHandOver(thread.id, bot.id, "browser", release, from);
    check(!live.useControl.getState().releasing && (await comes(() => onPc.get(bot.id) === "bot")), "the PC answers that it has the screen back");
  };
  await handBack(replaced);
  check(!(await lastCard(thread))?.outcome, "handing back from a card the bot has replaced leaves the new one alone");
  live.take();
  await until("control", mine);
  const releaseAndRetake = async () => {
    const confirmed = await live.release();
    live.take();
    await until("control", mine);
    return confirmed;
  };
  await finishHandOver(thread.id, bot.id, "browser", releaseAndRetake, card);
  check(mine() && onPc.get(bot.id) === "user" && !(await lastCard(thread))?.outcome, "taking control again before the card is settled keeps control, and the card waits");
  await handBack(card);
  check((await lastCard(thread))?.outcome === "done", "from the new card, it's settled as handed back");
  check(await comes(async () => (await messagesOf(thread)).at(-1)?.parts.some((p) => p.type === "text" && p.text.startsWith("Done."))), "and the bot carries on");
  cutWire();
  await until("the app to notice", () => useStore.getState().connection !== "connected");
  await connected();
  await Bun.sleep(2_500);
  check(!mine() && onPc.get(bot.id) === "bot", "after that, a lost connection takes no control");
  await askForHandOver(thread);
  await handBack();
  check((await lastCard(thread))?.outcome === "done", "without a card, the one still waiting for this screen is settled");
  const skipped = await askForHandOver(thread);
  useChat.setState({ windows: { [thread.id]: { ...EMPTY_WINDOW, loaded: true } } });
  check((await skipHandOver(thread.id, skipped)) === null && (await lastCard(thread))?.outcome === "skipped", "Skip settles the next card as skipped");

  console.log("\n# The screen goes away while in control");
  live.take();
  await until("control", mine);
  close();
  check(await comes(() => onPc.get(bot.id) === "bot"), "leaving the page gives control back on the PC");
  const again = openScreen(bot, "browser", true);
  await until("control", again.mine);
  await pc(`/api/bots/${bot.id}`, "DELETE");
  check(await comes(() => !again.mine()), "deleting the bot on the PC ends control in the app");
  again.close();
}

async function computer() {
  const { bot, thread } = await makeBot("Typist");
  console.log("\n# The bot's computer");
  await pc(`/api/threads/${thread.id}/messages`, "POST", { text: "Turn it on [computer]" });
  const isOn = async () => (await messagesOf(thread)).some((m) => m.status !== "streaming" && m.parts.some((p) => p.type === "text" && p.text === "My computer is on."));
  await until("the computer and its terminal", async () => existsSync(typedOnComputer) && (await isOn()));
  const { live, close, mine } = openScreen(bot, "computer", true);
  await until("control", mine);
  await hand(live).tap({ x: 640, y: 400 });
  const keys = keyboard(live);
  keys.type("Hello, World! 100%");
  keys.backspace(4);
  keys.type("#1");
  keys.enter();
  const typed = () => readFileSync(typedOnComputer, "utf8");
  check(await comes(() => typed() === "Hello, World! #1\n"), "letters, signs, Backspace and Return arrive in a Linux app", typed());
  await stopServer();
  check(await comes(() => !mine(), 3_000), "turning the PC off ends control in the app");
  await startServer();
  await connected();
  await Bun.sleep(2_500);
  check(!mine(), "once the PC is back the computer is off, and the app doesn't pretend to have control");
  close();
}

try {
  await startServer();
  await pc("/api/providers/claude", "PUT", { binaryPath: join(standIns, "claude") });
  followPc();
  const link = new URL((await pc<PairingLink>("/api/pairing-links", "POST")).url);
  link.port = String(wirePort);
  await pair(link.href);
  await connected();
  await tapAndType();
  await dropAndHandBack();
  await computer();
  check(!alerts.length, "no error came up on the way", alerts);
} catch (e) {
  check(false, (e as Error).message);
} finally {
  await stopServer();
  page.stop(true);
  wire.close();
  cutWire();
  if (failures) console.log(await Bun.file(join(scratch, "server.log")).text());
  rmSync(scratch, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(Number(failures > 0));
