import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { plugin, type Subprocess } from "bun";
import { BOT_TEMPLATES, blankBot } from "../../../shared/templates";
import type { Bot, HostInfo, Message, PairingLink, ServerEvent, Thread } from "../../../shared/types";

const root = join(import.meta.dir, "../../..");
const standIns = join(root, "mobile/e2e/stand-ins");
const port = Number(process.env.FABS_CHECK_PORT ?? 4957);
const pcName = "pc.fabs-e2e.ts.net";
const scratch = realpathSync(mkdtempSync(join(tmpdir(), "fabs-new-bot-")));

let failures = 0;
const check = (ok: boolean, line: string) => {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${line}`);
};

const sent: string[] = [];
const opened: string[] = [];
const alerts: string[] = [];
const inTransit: (() => Promise<unknown>)[] = [];
let slowRoad = false;
let beforeAnswer: Record<string, () => Promise<void>> = {};
let deaf = false;

async function phoneFetch(url: string, init: RequestInit) {
  const { pathname, host } = new URL(url);
  const call = `${init.method} ${pathname}`;
  sent.push(call);
  const headers = { ...(init.headers as Record<string, string>), Host: host };
  const { signal: _, ...rest } = init;
  const go = () => fetch(url.replace(pcName, "127.0.0.1"), { ...rest, headers });
  if (slowRoad && call === "POST /api/bots") {
    inTransit.push(go);
    throw new Error(`${pathname} took longer than 10 seconds`);
  }
  const res = await go().catch(() => null);
  if (!res) throw new Error("fetch failed: the PC is off");
  await beforeAnswer[call]?.();
  return res;
}

const Socket = WebSocket;
Object.assign(globalThis, {
  WebSocket: function (url: string, _protocols: null, { headers }: { headers: Record<string, string> }) {
    const socket = new Socket(url.replace(pcName, "127.0.0.1"), { headers: { ...headers, Host: new URL(url).host } });
    const hear = (heard: ((e: MessageEvent) => void) | null) => socket.addEventListener("message", (e) => void (deaf || heard?.(e)));
    return Object.defineProperty(socket, "onmessage", { set: hear });
  },
});

const native: Record<string, object> = {
  expo: { uuid: { v4: () => crypto.randomUUID() } },
  "expo/fetch": { fetch: phoneFetch },
  "expo-constants": { default: { expoConfig: { version: "0.1.0" } } },
  "expo-file-system": { File: class {}, Directory: class {}, Paths: {} },
  "expo-network": { getNetworkStateAsync: async () => ({ isConnected: true }), addNetworkStateListener: () => null },
  "expo-router": { router: { navigate: (to: string | { params: { id: string } }) => opened.push(typeof to === "string" ? to : to.params.id) }, useFocusEffect: () => null },
  "expo-secure-store": { setItemAsync: async () => null, getItemAsync: async () => null, deleteItemAsync: async () => null },
  "react-native": { Alert: { alert: (_: string, why: string) => alerts.push(why) }, AppState: { currentState: "active", addEventListener: () => null }, Keyboard: {}, Platform: { Version: "26.2" }, Settings: { get: () => null, set: ({ chat }: { chat: string }) => chat && opened.push(chat) }, Share: {} },
};
plugin({
  name: "the iPhone's own modules",
  setup: (build) => {
    for (const [name, exports] of Object.entries(native)) build.module(name, () => ({ exports, loader: "object" }));
  },
});

const { pair, disconnect, reconnect } = await import("../../../mobile/src/connection");
const { buildRows } = await import("../../../mobile/src/rows");
const { draftOf, isSending, loadNewest, openDirect, openRow, openScreen, openThread, outboxOf, retry, send, setText, startBot, useChat } = await import("../../../mobile/src/chat");
const { useStore } = await import("../../../mobile/src/store");

const servers = new Map<number, Subprocess>();

async function startServer(at = port) {
  const folder = join(scratch, String(at));
  const workRoot = join(folder, "work");
  mkdirSync(workRoot, { recursive: true });
  const server = Bun.spawn(["bun", "server/index.ts"], {
    cwd: root,
    env: {
      HOME: folder,
      PATH: `${standIns}:${dirname(process.execPath)}:/usr/bin:/bin`,
      FABS_HOST: "127.0.0.1",
      FABS_PORT: String(at),
      FABS_DATA_DIR: join(folder, "data"),
      FABS_WORK_ROOT: workRoot,
      FABS_E2E_WORK_MS: "200",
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
    const host = await fetch(`http://127.0.0.1:${at}/api/host`).then((r) => (r.ok ? (r.json() as Promise<HostInfo>) : null), () => null);
    if (host && host.workRoot !== workRoot) throw new Error(`a server this run didn't start answers on port ${at}`);
    return host !== null;
  });
}

async function stopServer() {
  servers.get(port)?.kill("SIGTERM");
  await servers.get(port)?.exited;
  await until("the app to notice", () => useStore.getState().connection !== "connected");
}

async function backOn() {
  if (servers.get(port)?.exitCode !== null) await startServer();
  reconnect();
  await connected();
}

async function until(what: string, test: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 200; i++) {
    if (await test()) return;
    await Bun.sleep(100);
  }
  throw new Error(`timed out waiting for ${what}`);
}

const post = (body: unknown) => fetch(`http://127.0.0.1:${port}/api/bots`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

async function pc<T>(path: string, method = "GET", at = port, body?: unknown): Promise<T> {
  const res = await fetch(`http://127.0.0.1:${at}${path}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`${method} ${path} answered ${res.status}`);
  return res.json() as Promise<T>;
}

const named = async (name: string) => (await pc<Bot[]>("/api/bots")).filter((b) => b.name === name);
const inApp = (id: string) => useStore.getState().bots.some((b) => b.id === id);
const directIn = (threads: Thread[], botId: string) => threads.find((t) => t.kind === "direct" && t.memberIds.join() === botId);
const newBot = (name: string, look: Partial<typeof blankBot> = {}) => ({ ...blankBot, ...look, name, id: crypto.randomUUID() });
const wentOut = (threadId: string) => until("the message to go out", () => !isSending(useChat.getState(), threadId));
const connected = () => until("the app to connect", () => useStore.getState().connection === "connected" && useStore.getState().loaded);
const made = () => sent.filter((call) => call === "POST /api/bots").length;
const DROPPED = "The connection to your PC dropped. Try again.";
const GONE = "It was deleted on your PC.";
const lost = async () => {
  throw new Error("fetch failed: the connection was lost");
};
function held() {
  let release = () => {};
  const wait = new Promise<void>((resolve) => (release = resolve));
  return { wait: () => wait, release };
}
const newBotScreen = (name: string) => {
  let draft = newBot(name);
  return () =>
    startBot(draft).catch((e: { status: number }) => {
      if (e.status === 410) draft = newBot(name);
      throw e;
    });
};
const fromUser = async (threadId: string) => (await pc<Message[]>(`/api/threads/${threadId}/messages`)).filter((m) => m.author === "user").length;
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

async function hearAgain() {
  deaf = false;
  await stopServer();
  await backOn();
}

async function loseAnswer(name: string, attempt: () => Promise<string | null>) {
  beforeAnswer = { "POST /api/bots": lost };
  await reasonOf(attempt());
  beforeAnswer = {};
  const [bot] = await named(name);
  await until("the app to hear about the bot", () => inApp(bot!.id) && !!directIn(useStore.getState().threads, bot!.id));
  return [bot!.id, directIn(useStore.getState().threads, bot!.id)!.id] as const;
}

async function checkFirstMessage(threadId: string) {
  await loadNewest(threadId);
  setText(threadId, "Water the plants");
  send(threadId);
  await wentOut(threadId);
  const arrived = await fromUser(threadId).catch(() => 0);
  check(arrived === 1 && !outboxOf(useChat.getState(), threadId).length, "its chat on the PC gets the first message");
}

try {
  await startServer();
  const { url } = await pc<PairingLink>("/api/pairing-links", "POST");
  await pair(url);
  await connected();

  console.log("# A suggestion");
  const engineer = newBot("Engineer", BOT_TEMPLATES.find((t) => t.name === "Engineer"));
  const engineerChat = (await startBot(engineer))!;
  await checkBot(engineer, engineerChat);

  console.log("\n# A made-up bot");
  const helper = newBot("Garden Helper", { shape: "flower", color: "#FF2E93" });
  const helperChat = await startBot(helper);
  await checkBot(helper, helperChat);

  console.log("\n# The PC's answer gets lost");
  const planner = newBot("Trip Planner");
  beforeAnswer = { "POST /api/bots": lost };
  check((await reasonOf(startBot(planner))) === "Can't reach your PC. Check that Tailscale is on.", "the screen gets the app's usual reason");
  beforeAnswer = {};
  const plannerChat = await startBot(planner);
  await checkBot(planner, plannerChat);

  console.log("\n# The first try only reaches the PC after the second one");
  const slow = newBot("Slow Road");
  slowRoad = true;
  await reasonOf(startBot(slow));
  slowRoad = false;
  const slowChat = await startBot(slow);
  await inTransit[0]!();
  await checkBot(slow, slowChat);

  console.log("\n# The bot is changed on the PC before trying again");
  const repainted = newBot("Repainted");
  beforeAnswer = { "POST /api/bots": lost };
  await reasonOf(startBot(repainted));
  beforeAnswer = {};
  const [first] = await named("Repainted");
  await pc(`/api/bots/${first!.id}`, "PUT", port, { color: "#00C060", role: "Changed on the PC" });
  await checkBot({ ...repainted, color: "#00C060", role: "Changed on the PC" }, await startBot(repainted));

  console.log("\n# The PC has another bot that looks the same, which the app hasn't heard about");
  deaf = true;
  const twin = newBot("Twin");
  await pc("/api/bots", "POST", port, { name: twin.name, shape: twin.shape, color: twin.color, role: "Somebody else's bot" });
  const twinChat = await startBot(twin);
  const twins = await named("Twin");
  const opens = (await pc<Thread[]>("/api/threads")).find((t) => t.id === twinChat);
  check(twins.length === 2 && twins.find((b) => opens?.memberIds.includes(b.id))?.role === "", "a first try makes a new bot and opens that one's chat");

  console.log("\n# The answer gets lost, and the live connection stopped delivering without closing");
  const quiet = newBot("Quiet Line");
  beforeAnswer = { "POST /api/bots": lost };
  await reasonOf(startBot(quiet));
  beforeAnswer = {};
  check(useStore.getState().connection === "connected" && !useStore.getState().bots.some((b) => b.name === quiet.name), "the app still says connected and hasn't heard about the bot");
  await checkBot(quiet, await startBot(quiet));

  console.log("\n# The PC drops between making the bot and opening its chat");
  const dropped = newBot("Dropped Line");
  beforeAnswer = { "POST /api/bots": stopServer };
  const why = await reasonOf(startBot(dropped));
  beforeAnswer = {};
  check(why === DROPPED, `the screen says why: "${why}"`);
  deaf = false;
  await backOn();
  await checkBot(dropped, await startBot(dropped));

  console.log("\n# The app already has the bot and its chat when the PC drops");
  const heard = newBot("Heard Early");
  beforeAnswer = {
    "POST /api/bots": async () => {
      await until("the live updates", () => useStore.getState().threads.some((t) => t.preview.startsWith("Hey, I'm Heard Early")));
      await stopServer();
    },
  };
  const whyHeard = await reasonOf(startBot(heard));
  beforeAnswer = {};
  check(whyHeard === DROPPED, `the screen still says it, and no chat opens: "${whyHeard}"`);
  await backOn();
  await checkBot(heard, await startBot(heard));

  console.log("\n# The bot is deleted on the PC while the app waits for its chat");
  const shortLived = newBot("Short Lived");
  deaf = true;
  const chat = held();
  const answered: string[] = [];
  beforeAnswer = {
    "POST /api/bots": async () => {
      const [bot] = await named("Short Lived");
      beforeAnswer[`POST /api/bots/${bot!.id}/direct`] = async () => {
        answered.push(bot!.id);
        await chat.wait();
      };
    },
  };
  const starting = reasonOf(startBot(shortLived));
  await until("the app to ask for the chat", () => answered.length > 0);
  deaf = false;
  await pc(`/api/bots/${answered[0]}`, "DELETE");
  await until("the app to hear about it", () => !inApp(answered[0]!));
  chat.release();
  const whyDeleted = await starting;
  beforeAnswer = {};
  check(whyDeleted === GONE, `the screen says why: "${whyDeleted}"`);
  check(!directIn(useStore.getState().threads, answered[0]!), "its chat doesn't reach the app's list");

  const lives = [
    { name: "Second Life", what: "and the app hears about it", heard: true },
    { name: "Third Life", what: "and the app doesn't hear about it" },
    { name: "Fourth Life", what: "after its chat, and the app doesn't hear about either", chatFirst: true },
    { name: "Fifth Life", what: "after its chat, and the PC restarts", chatFirst: true, restarts: true },
  ];
  for (const { name, what, heard, chatFirst, restarts } of lives) {
    console.log(`\n# The bot is deleted on the PC after a lost answer, ${what}`);
    if (deaf) await hearAgain();
    const attempt = newBotScreen(name);
    const [gone, oldChat] = await loseAnswer(name, attempt);
    deaf = !heard;
    if (chatFirst) await pc(`/api/threads/${oldChat}`, "DELETE");
    await pc(`/api/bots/${gone}`, "DELETE");
    if (heard) await until("the app to hear about it", () => !inApp(gone));
    if (restarts) await hearAgain();
    const whyGone = await reasonOf(attempt());
    check(whyGone === GONE && !(await named(name)).length, `the next try makes nothing and says why: "${whyGone}"`);
    check(!inApp(gone), "the deleted bot is out of the app's list");
    const freshChat = await attempt();
    await checkBot(newBot(name), freshChat);
    await checkFirstMessage(freshChat!);
  }

  console.log("\n# Only the chat is deleted on the PC after a lost answer, and the app doesn't hear about it");
  const talker = newBotScreen("New Chat");
  const [talkerId, deletedChat] = await loseAnswer("New Chat", talker);
  await pc(`/api/threads/${deletedChat}/messages`, "POST", port, { text: "Which day? [ask]" });
  await until("its question to reach the app", () => !!directIn(useStore.getState().threads, talkerId)?.needsYou);
  deaf = true;
  await pc(`/api/threads/${deletedChat}`, "DELETE");
  const reopened = await pc<Thread>(`/api/bots/${talkerId}/direct`, "POST");
  const talkerChat = await talker();
  check(talkerChat === reopened.id && (await named("New Chat")).length === 1, "trying again opens the same bot's chat of today");
  await checkFirstMessage(talkerChat!);
  opened.length = 0;
  const { bots: botsNow, threads: threadsNow } = useStore.getState();
  openRow(buildRows(botsNow, threadsNow, "New Chat")[0]!);
  await until("the row to open", () => opened.length > 0);
  check(opened.join() === reopened.id, "a tap on its row opens that one too, not the old one that still asked something");

  console.log("\n# The bot is deleted on the PC before the app asks for its chat, and the app doesn't hear about it");
  const early = newBotScreen("Early Exit");
  let exited = "";
  beforeAnswer = {
    "POST /api/bots": async () => {
      exited = (await named("Early Exit"))[0]!.id;
      await pc(`/api/bots/${exited}`, "DELETE");
    },
  };
  const whyEarly = await reasonOf(early());
  beforeAnswer = {};
  check(whyEarly === GONE && !inApp(exited), `the screen says why, and the bot is out of the app's list: "${whyEarly}"`);
  await early();
  check((await named("Early Exit")).length === 1, "the next try makes a new bot");
  await hearAgain();

  console.log("\n# The same id twice at once, and ids that aren't lowercase UUIDs");
  const events: ServerEvent[] = [];
  const watcher = new Socket(`ws://127.0.0.1:${port}/ws`);
  watcher.addEventListener("message", (e) => void events.push(JSON.parse(String(e.data)) as ServerEvent));
  await until("the live updates", () => events.some((e) => e.type === "hello"));
  const pairOfTwo = newBot("One Of Two");
  const both = await Promise.all([post(pairOfTwo), post(pairOfTwo)].map(async (res) => ((await (await res).json()) as Bot).id));
  await post(newBot("Last One"));
  await until("the live updates", () => events.some((e) => e.type === "bot" && e.bot.name === "Last One"));
  const oneChat = directIn(await pc<Thread[]>("/api/threads"), pairOfTwo.id);
  const greetings = oneChat ? (await pc<Message[]>(`/api/threads/${oneChat.id}/messages`)).length : 0;
  check((await named("One Of Two")).length === 1 && both.every((id) => id === pairOfTwo.id), "both answers are the same one bot");
  check(greetings === 1 && events.filter((e) => e.type === "bot" && e.bot.name === "One Of Two").length === 1, "it says hello once, and one live update goes out");
  watcher.close();
  const bad = ["made-up", crypto.randomUUID().toUpperCase(), "", 7, null];
  const refused = await Promise.all(bad.map(async (id) => (await post({ ...blankBot, name: "Bad Id", id })).status));
  check(refused.every((status) => status === 400) && !(await named("Bad Id")).length, `${bad.length} bad ids are refused with 400 and make no bot`);
  const withoutId = await post({ ...blankBot, name: "From The Web" });
  check(withoutId.ok && (await named("From The Web")).length === 1, "without an id, like the web app, it works as before");

  console.log("\n# Tapping rows in the list");
  const engineerId = (await named("Engineer"))[0]!.id;
  const helperId = (await named("Garden Helper"))[0]!.id;
  const forgetEngineersChat = async () => {
    await pc(`/api/threads/${directIn(await pc<Thread[]>("/api/threads"), engineerId)!.id}`, "DELETE");
    await until("the app to hear about it", () => !directIn(useStore.getState().threads, engineerId));
  };
  await forgetEngineersChat();
  const row = held();
  beforeAnswer = { [`POST /api/bots/${engineerId}/direct`]: row.wait };
  opened.length = 0;
  const pending = openDirect(engineerId);
  openScreen("/new-bot");
  row.release();
  await pending;
  beforeAnswer = {};
  check(opened.join() === "/new-bot", "a slow chat doesn't open over New bot after a tap on +");
  opened.length = 0;
  const cached = openDirect(helperId);
  openThread(plannerChat!);
  await cached;
  check(opened.at(-1) === plannerChat, "a second tap in the same moment wins over a chat the app already has");
  await forgetEngineersChat();
  await stopServer();
  opened.length = 0;
  await openDirect(helperId);
  check(opened.join() === helperChat && !alerts.length, "with the PC off, a row still opens the chat the app already has");
  await openDirect(engineerId);
  check(opened.length === 1 && alerts.length === 1, `one it doesn't have says why: "${alerts[0]}"`);
  await backOn();

  console.log("\n# The PC drops between making the bot and the first message");
  const chatId = plannerChat!;
  const text = "Plan a weekend in Rome";
  await loadNewest(chatId);
  setText(chatId, text);
  await stopServer();
  check(!send(chatId) && draftOf(useChat.getState(), chatId).text === text, `the message is kept: "${useChat.getState().notices[chatId]}"`);
  await backOn();
  await loadNewest(chatId);
  check((await fromUser(chatId)) === 0, "the PC hasn't got it yet");
  const [greeting] = await pc<Message[]>(`/api/threads/${chatId}/messages`);
  beforeAnswer = { [`POST /api/messages/${greeting!.id}/answer`]: lost };
  deaf = true;
  send(chatId);
  await wentOut(chatId);
  deaf = false;
  beforeAnswer = {};
  const [unsent] = outboxOf(useChat.getState(), chatId);
  check(unsent?.text === text && !!unsent.problem && !draftOf(useChat.getState(), chatId).text, `once the PC is back it goes out as the answer to the bot's first question, but the PC's reply and the live update get lost: "${unsent?.problem}"`);
  retry(chatId, unsent!.id);
  await wentOut(chatId);
  check(!outboxOf(useChat.getState(), chatId).length && (await fromUser(chatId)) === 1, "Try again settles it, and the PC has the message once");

  console.log("\n# The PC says no");
  writeFileSync(join(scratch, String(port), "work/no-room"), "");
  const reason = await reasonOf(startBot(newBot("No Room")));
  check(reason.startsWith("Could not prepare desk folder"), "the screen gets the PC's own reason");
  check((await named("No Room")).length === 0, "no bot was made");

  console.log("\n# The PC is off");
  await stopServer();
  const posts = made();
  const off = await reasonOf(startBot(newBot("Late Bot")));
  check(off === DROPPED && made() === posts, `nothing goes out: "${off}"`);
  await backOn();
  check((await named("Late Bot")).length === 0, "no bot was made");

  console.log("\n# This iPhone disconnects while the PC makes the bot");
  beforeAnswer = { "POST /api/bots": async () => void (await disconnect()) };
  check((await startBot(newBot("Left Early"))) === null, "there is no chat to open");
  beforeAnswer = {};
  const left = useStore.getState();
  check(left.phase === "unpaired" && !left.bots.length && !left.threads.length, "the app is on the connect screen with nothing from the PC");
  await pair((await pc<PairingLink>("/api/pairing-links", "POST")).url);

  console.log("\n# Another PC is paired while the first one makes the bot");
  await connected();
  await startServer(port + 1);
  const other = await pc<PairingLink>("/api/pairing-links", "POST", port + 1);
  beforeAnswer = {
    "POST /api/bots": async () => {
      await disconnect();
      await pair(other.url);
      await connected();
    },
  };
  const directs = () => sent.filter((call) => call.endsWith("/direct")).length;
  const asked = directs();
  check((await startBot(newBot("Left Behind"))) === null, "there is no chat to open");
  check((await named("Left Behind")).length === 1, "the first PC has the bot");
  const { bots, threads } = useStore.getState();
  const ids = (list: { id: string }[]) => list.map((item) => item.id).sort().join();
  const same = ids(bots) === ids(await pc<Bot[]>("/api/bots", "GET", port + 1)) && ids(threads) === ids(await pc<Thread[]>("/api/threads", "GET", port + 1));
  check(same, "the app shows the second PC's own bots and chats, nothing else");
  check(directs() === asked, "the app never asks the second PC for its chat");
  await disconnect();
} finally {
  await Promise.all([...servers.values()].map((server) => (server.kill("SIGTERM"), server.exited)));
  rmSync(scratch, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(Number(failures > 0));
