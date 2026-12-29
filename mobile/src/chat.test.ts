import { beforeEach, expect, mock, test } from "bun:test";
import * as React from "react";
import { create } from "zustand";
import { blankBot } from "../../shared/templates";
import type { Bot, Message, MessagePart, ServerEvent, Thread } from "../../shared/types";
import type { HomeState } from "./home";

type Call = { path: string; body?: unknown; resolve(value: unknown): void; reject(error: unknown): void };

class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

let calls: Call[] = [];
let pairing = 0;
let session = 0;
const forgotten: (() => void)[] = [];
const listeners: ((event: ServerEvent) => void)[] = [];
const navigate = mock((_: string | { params: { id: string } }) => {});
let alerts: string[] = [];
let copiesDeleted: string[] = [];
let leaveChat: () => void = () => {};

mock.module("react", () => ({ ...React, default: React, useCallback: <T>(f: T) => f }));
mock.module("react-native", () => ({ AccessibilityInfo: {}, Alert: { alert: (_: string, why: string) => alerts.push(why) }, AppState: { currentState: "active", addEventListener: () => {} } }));
mock.module("expo-router", () => ({ router: { navigate }, useFocusEffect: (effect: () => () => void) => (leaveChat = effect()) }));
mock.module("expo-file-system", () => ({ File: class { bytes = async () => new Uint8Array(1); } }));
mock.module("expo", () => ({ uuid: { v4: () => crypto.randomUUID() } }));
const home = create<HomeState>(() => ({ threadId: null, listOpen: false, dragging: false }));
mock.module("./home", () => ({ showChat: () => {}, useHome: home }));
mock.module("./files", () => ({ clearFiles: () => {}, shareDeskFile: () => {}, deleteCopy: (uri: string) => copiesDeleted.push(uri) }));
mock.module("./api", () => ({
  ApiError,
  UNREACHABLE: "Can't reach your PC.",
  isPicture: () => false,
  api: (path: string, options: { body?: unknown } = {}) => new Promise((resolve, reject) => calls.push({ path, body: options.body, resolve, reject })),
}));
mock.module("./connection", () => ({
  currentPc: () => null,
  currentPairing: () => {
    const mine = pairing;
    return () => mine === pairing;
  },
  currentSession: () => {
    const mine = session;
    return () => mine === session;
  },
  newestOnly: () => {
    let last = 0;
    return () => {
      const mine = ++last;
      return () => mine === last;
    };
  },
  onForget: (listener: () => void) => forgotten.push(listener),
  onServerEvent: (listener: (event: ServerEvent) => void) => listeners.push(listener),
  reconnect: () => {},
}));

const chat = await import("./chat");
const { apply, reset, useStore, wasDeleted } = await import("./store");
const { draftCard } = await import("./thread");

const emit = (event: ServerEvent) => listeners.forEach((listener) => listener(event));
const hello = () => {
  session++;
  emit({ type: "hello" } as ServerEvent);
};
const unpair = () => {
  pairing++;
  session++;
  forgotten.forEach((listener) => listener());
};
const callTo = (path: string) => calls.findLast((c) => c.path === path)!;
const posted = (threadId: string) => calls.filter((c) => c.path === `/api/threads/${threadId}/messages`);
const draft = (threadId: string) => chat.draftOf(chat.useChat.getState(), threadId);
const outbox = (threadId: string) => chat.outboxOf(chat.useChat.getState(), threadId);
const nextCard = (threadId: string) => draftCard(chat.windowOf(chat.useChat.getState(), threadId).messages, draft(threadId), chat.takenOf(chat.useChat.getState(), threadId));
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

const thread = (id: string, unread = 0): Thread => ({ id, title: "", topic: "", kind: "group", memberIds: ["a", "b"], createdAt: 1, updatedAt: 1, preview: "", unread, needsYou: false });
const message = (id: string, threadId: string, seq: number, parts: MessagePart[], author: Message["author"] = "bot"): Message => ({
  id,
  threadId,
  seq,
  author,
  botId: author === "bot" ? "a" : null,
  fromBotId: null,
  parts,
  status: "done",
  createdAt: seq,
});
const question = (id: string, threadId: string, seq: number, answered?: number) =>
  message(id, threadId, seq, [{ type: "question", question: "When?", options: ["Friday", "Something else"], answered }]);
const typedAnswer = (id: string, threadId: string, seq: number, text: string) =>
  message(id, threadId, seq, [{ type: "question", question: "When?", options: ["Friday", "Something else"], answered: -1, customAnswer: text }]);

async function open(threadId: string, messages: Message[], unread = 0, atHome = false) {
  useStore.setState({ connection: "connected", threads: [...useStore.getState().threads, thread(threadId, unread)] });
  chat.useOpenChat(threadId, atHome);
  callTo(`/api/threads/${threadId}/messages?limit=50`).resolve(messages);
  await settled();
}

beforeEach(() => {
  calls = [];
  alerts = [];
  copiesDeleted = [];
  navigate.mockClear();
});

const text = (t: string): MessagePart[] => [{ type: "text", text: t }];
const page = (threadId: string) => Array.from({ length: 50 }, (_, i) => message(`${threadId}-${i + 51}`, threadId, i + 51, text(`${i + 51}`)));
const photo = (key: string) => ({ key, uri: `file:///${key}.png`, name: `${key}.png`, type: "image/png", width: 1, height: 1 });

test("a send started before pairing with another PC never reaches the new PC", async () => {
  await open("t1", []);
  chat.addPhotos("t1", [photo("one"), photo("two")]);
  chat.setText("t1", "Look");
  chat.send("t1");
  await settled();
  unpair();
  callTo("/api/upload").resolve([{ fileId: "f1" }]);
  await settled();
  expect(calls.filter((c) => c.path === "/api/upload")).toHaveLength(1);
  expect(posted("t1")).toHaveLength(0);
  expect(chat.useChat.getState().outbox).toEqual({});
});

test("after a lost answer, Try again reuses the message id, and a page holding that id settles it", async () => {
  await open("t2", []);
  chat.setText("t2", "Hi");
  chat.send("t2");
  await settled();
  posted("t2")[0]!.reject(new ApiError(0, "Can't reach your PC."));
  await settled();
  const [failed] = outbox("t2");
  expect(failed?.problem).toBe("Can't reach your PC.");
  chat.retry("t2", failed!.id);
  await settled();
  const [a, b] = posted("t2").map((c) => (c.body as { id: string }).id);
  expect(b).toBe(a!);
  posted("t2")[1]!.reject(new ApiError(0, "Can't reach your PC."));
  hello();
  callTo("/api/threads/t2/messages?limit=50").resolve([message(a!, "t2", 1, text("Hi"), "user")]);
  await settled();
  expect(outbox("t2")).toEqual([]);
});

test("a Something else pick stays with its question even when that question closes before the first keystroke", async () => {
  await open("t3", [question("qa", "t3", 1), question("qb", "t3", 2)]);
  chat.pickCard("t3", { messageId: "qa", partIndex: 0 });
  emit({ type: "message", message: question("qa", "t3", 1, 1) });
  chat.setText("t3", "Saturday");
  chat.send("t3");
  await settled();
  callTo("/api/messages/qa/answer").reject(new ApiError(400, "can't answer that"));
  await settled();
  expect(calls.some((c) => c.path === "/api/messages/qb/answer")).toBe(false);
  const [failed] = outbox("t3");
  expect(failed).toMatchObject({ text: "Saturday", card: null });
  chat.retry("t3", failed!.id);
  await settled();
  expect(posted("t3")[0]!.body).toEqual({ id: failed!.id, text: "Saturday", fileIds: [] });
});

test("a late answer to one send never changes which question the next draft is for", async () => {
  await open("t11", [question("qa", "t11", 1), question("qb", "t11", 2), question("qc", "t11", 3)]);
  chat.pickCard("t11", { messageId: "qa", partIndex: 0 });
  chat.setText("t11", "Teal");
  chat.send("t11");
  await settled();
  chat.pickCard("t11", { messageId: "qb", partIndex: 0 });
  chat.setText("t11", "Navy");
  callTo("/api/messages/qa/answer").reject(new ApiError(400, "can't answer that"));
  await settled();
  chat.send("t11");
  await settled();
  expect(callTo("/api/messages/qb/answer").body).toEqual({ partIndex: 0, text: "Navy" });
  expect(calls.some((c) => c.path === "/api/messages/qc/answer")).toBe(false);
});

test("a question whose typed answer is going out isn't the next text's question, and after a failure only comes back while it's still open", async () => {
  await open("t13", [question("qa", "t13", 1), question("qb", "t13", 2)]);
  chat.setText("t13", "Saturday");
  chat.send("t13");
  expect(nextCard("t13")).toEqual({ messageId: "qa", partIndex: 0 });
  chat.setText("t13", "Hi");
  expect(draft("t13").card).toEqual({ messageId: "qa", partIndex: 0 });
  chat.setText("t13", "");
  await settled();
  callTo("/api/messages/qb/answer").reject(new ApiError(0, "Can't reach your PC."));
  await settled();
  expect(outbox("t13")[0]?.card).toEqual({ messageId: "qb", partIndex: 0 });
  expect(nextCard("t13")).toEqual({ messageId: "qb", partIndex: 0 });
  emit({ type: "message", message: question("qb", "t13", 2, 0) });
  expect(nextCard("t13")).toEqual({ messageId: "qa", partIndex: 0 });
});

test("after the PC's 200, a late copy that still shows the question open doesn't give it back to the next text", async () => {
  await open("t16", [question("qa", "t16", 1), { ...question("qb", "t16", 2), status: "streaming" }]);
  chat.setText("t16", "Teal");
  chat.send("t16");
  await settled();
  callTo("/api/messages/qb/answer").resolve({ ok: true });
  await settled();
  emit({ type: "message", message: question("qb", "t16", 2) });
  chat.setText("t16", "Teal");
  emit({ type: "message", message: typedAnswer("qb", "t16", 2, "Teal") });
  chat.send("t16");
  await settled();
  expect(calls.filter((c) => c.path === "/api/messages/qb/answer")).toHaveLength(1);
  expect(callTo("/api/messages/qa/answer").body).toEqual({ partIndex: 0, text: "Teal" });
});

test("a letter on its way keeps its question from the next text, and a refused one gives it back only while the chat shows it open", async () => {
  await open("t17", [question("qa", "t17", 1), question("qb", "t17", 2)]);
  const tapped = chat.answer(question("qb", "t17", 2), 0, { option: 0 });
  chat.setText("t17", "Hi");
  expect(draft("t17").card).toEqual({ messageId: "qa", partIndex: 0 });
  chat.setText("t17", "");
  callTo("/api/messages/qb/answer").reject(new ApiError(400, "can't answer that"));
  await tapped;
  expect(nextCard("t17")).toEqual({ messageId: "qb", partIndex: 0 });
  emit({ type: "message", message: question("qb", "t17", 2, 1) });
  expect(nextCard("t17")).toEqual({ messageId: "qa", partIndex: 0 });
});

test("a 200 between a reconnect and its page keeps the page's finished reply", async () => {
  await open("t18", [question("qa", "t18", 1), { ...question("qb", "t18", 2), status: "streaming" }]);
  chat.setText("t18", "Teal");
  chat.send("t18");
  await settled();
  hello();
  callTo("/api/messages/qb/answer").resolve({ ok: true });
  await settled();
  const finished = message("qb", "t18", 2, [...typedAnswer("qb", "t18", 2, "Teal").parts, { type: "text", text: "Thanks" }]);
  callTo("/api/threads/t18/messages?limit=50").resolve([question("qa", "t18", 1), finished]);
  await settled();
  expect(chat.windowOf(chat.useChat.getState(), "t18").messages.at(-1)).toEqual(finished);
  expect(outbox("t18")).toEqual([]);
});

test("an empty box keeps a question only after Something else: clearing the text or tapping a letter lets go of it", async () => {
  await open("t10", [question("qa", "t10", 1)]);
  chat.setText("t10", "x");
  chat.setText("t10", "");
  emit({ type: "message", message: question("qb", "t10", 2) });
  chat.setText("t10", "Sat");
  expect(draft("t10").card).toEqual({ messageId: "qb", partIndex: 0 });
  chat.setText("t10", "");
  chat.pickCard("t10", { messageId: "qb", partIndex: 0 });
  void chat.answer(question("qb", "t10", 2), 0, { option: 0 });
  expect(draft("t10").card).toBe(undefined);
});

test("a letter tap on the question the box's text is for keeps that text on its question", async () => {
  await open("t14", [question("qa", "t14", 1), question("qb", "t14", 2)]);
  chat.pickCard("t14", { messageId: "qa", partIndex: 0 });
  chat.setText("t14", "A only");
  void chat.answer(question("qa", "t14", 1), 0, { option: 0 });
  expect(draft("t14").card).toEqual({ messageId: "qa", partIndex: 0 });
});

test("a photo its live copy confirmed stays sent when its answer fails, and isn't sent again with the next text", async () => {
  await open("t9", []);
  chat.addPhotos("t9", [photo("p")]);
  chat.send("t9");
  await settled();
  chat.setText("t9", "Next");
  callTo("/api/upload").resolve([{ fileId: "f9" }]);
  await settled();
  const sent = posted("t9")[0]!;
  sent.reject(new ApiError(0, "Can't reach your PC."));
  await settled();
  emit({ type: "message", message: message((sent.body as { id: string }).id, "t9", 1, [{ type: "file", fileId: "f9", name: "p.png", size: 1 }], "user") });
  expect(outbox("t9")).toEqual([]);
  chat.send("t9");
  await settled();
  expect(posted("t9")[1]!.body).toMatchObject({ text: "Next", fileIds: [] });
});

test("Try again after a photo upload failed halfway uploads only the photos that didn't make it", async () => {
  await open("t12", []);
  chat.addPhotos("t12", [photo("a"), photo("b")]);
  chat.send("t12");
  await settled();
  callTo("/api/upload").resolve([{ fileId: "fa" }]);
  await settled();
  callTo("/api/upload").reject(new ApiError(0, "Can't reach your PC."));
  await settled();
  chat.retry("t12", outbox("t12")[0]!.id);
  await settled();
  expect(calls.filter((c) => c.path === "/api/upload")).toHaveLength(3);
  callTo("/api/upload").resolve([{ fileId: "fb" }]);
  await settled();
  expect(posted("t12")[0]!.body).toMatchObject({ fileIds: ["fa", "fb"] });
});

test("a chat deleted on the PC uploads no more of its photos, and loses its outbox and draft", async () => {
  await open("t15", []);
  chat.addPhotos("t15", [photo("one"), photo("two")]);
  chat.send("t15");
  await settled();
  chat.setText("t15", "next");
  useStore.setState({ threads: useStore.getState().threads.filter((t) => t.id !== "t15") });
  emit({ type: "thread.deleted", threadId: "t15" });
  callTo("/api/upload").resolve([{ fileId: "f1" }]);
  await settled();
  expect(calls.filter((c) => c.path === "/api/upload")).toHaveLength(1);
  expect(chat.useChat.getState().outbox.t15).toBe(undefined);
  expect(chat.useChat.getState().drafts.t15).toBe(undefined);
});

test("a chat is only marked read once its messages loaded", async () => {
  useStore.setState({ connection: "connected", threads: [...useStore.getState().threads, thread("t4", 1)] });
  chat.useOpenChat("t4", false);
  callTo("/api/threads/t4/messages?limit=50").reject(new ApiError(0, "Can't reach your PC."));
  await settled();
  expect(calls.some((c) => c.path === "/api/threads/t4/read")).toBe(false);
  void chat.loadNewest("t4");
  callTo("/api/threads/t4/messages?limit=50").resolve([]);
  await settled();
  expect(calls.some((c) => c.path === "/api/threads/t4/read")).toBe(true);
});

test("a reply that arrives under the list or while it's dragged stays unread until that chat shows again", async () => {
  const read = () => calls.some((c) => c.path === "/api/threads/t40/read");
  home.setState({ threadId: "t40" });
  await open("t40", [], 0, true);
  home.setState({ dragging: true });
  useStore.setState({ threads: [thread("t40", 1), thread("t41")] });
  emit({ type: "thread", thread: thread("t40", 1) });
  home.setState({ threadId: "t41" });
  home.setState({ dragging: false });
  void chat.loadNewest("t40");
  callTo("/api/threads/t40/messages?limit=50").resolve([]);
  await settled();
  expect(read()).toBe(false);
  home.setState({ threadId: "t40", listOpen: true });
  home.setState({ listOpen: false });
  expect(read()).toBe(true);
});

test("the new line marks what the PC says came first while the chat was out of sight, and live replies don't move it", async () => {
  const newFrom = () => chat.useChat.getState().newFrom.t30;
  const unread = (firstUnreadId: string) => {
    useStore.setState({ threads: [{ ...thread("t30", 1), firstUnreadId }] });
    emit({ type: "thread", thread: thread("t30", 1) });
  };
  home.setState({ threadId: "t30", listOpen: false });
  await open("t30", [message("a", "t30", 1, text("One")), message("b", "t30", 2, text("Two"))], 0, true);
  emit({ type: "message", message: message("live", "t30", 3, text("Three")) });
  unread("live");
  expect(newFrom()).toBe(undefined);
  useStore.setState({ threads: [thread("t30", 0)] });
  home.setState({ listOpen: true });
  emit({ type: "message", message: message("a", "t30", 1, text("One, done")) });
  home.setState({ listOpen: false });
  unread("a");
  expect(newFrom()).toBe("a");
  emit({ type: "message", message: message("later", "t30", 4, text("Four")) });
  unread("later");
  expect(newFrom()).toBe("a");
});

test("after a lost connection the new line skips the replies that were already seen, even if the PC never heard they were read", async () => {
  await open("t31", [], 0);
  const seen = message("seen", "t31", 1, text("One"));
  emit({ type: "message", message: seen });
  useStore.setState({ threads: [{ ...thread("t31", 2), firstUnreadId: "seen" }] });
  calls = [];
  hello();
  callTo("/api/threads/t31/messages?limit=50").resolve([seen, message("missed", "t31", 2, text("Two"))]);
  await settled();
  expect(chat.useChat.getState().newFrom.t31).toBe("missed");
});

test("the copy of a photo survives the move from the draft to sending and goes once the PC has it", async () => {
  await open("t50", []);
  chat.addPhotos("t50", [photo("kept"), photo("removed")]);
  chat.removePhoto("t50", "removed");
  expect(copiesDeleted).toEqual(["file:///removed.png"]);
  chat.send("t50");
  await settled();
  callTo("/api/upload").resolve([{ fileId: "f1" }]);
  await settled();
  expect(copiesDeleted).toEqual(["file:///removed.png"]);
  callTo("/api/threads/t50/messages").resolve({});
  await settled();
  expect(copiesDeleted).toEqual(["file:///removed.png", "file:///kept.png"]);
});

test("a page asked for before a reconnect is dropped, so it neither marks the chat read nor hides the retry", async () => {
  await open("t5", []);
  void chat.loadNewest("t5");
  useStore.setState({ threads: [thread("t5", 1)] });
  hello();
  const [, before, after] = calls.filter((c) => c.path === "/api/threads/t5/messages?limit=50");
  before!.resolve([]);
  await settled();
  expect(chat.windowOf(chat.useChat.getState(), "t5").stale).toBe(true);
  expect(calls.some((c) => c.path === "/api/threads/t5/read")).toBe(false);
  after!.reject(new ApiError(0, "Can't reach your PC."));
  await settled();
  expect(chat.useChat.getState().loadFailed.t5).toBe(true);
});

test("an older page from an earlier pairing doesn't drop the live edits the next one collects", async () => {
  await open("t6", page("t6"));
  void chat.loadOlder("t6");
  const first = callTo("/api/threads/t6/messages?limit=50&before=51");
  unpair();
  await open("t6", page("t6"));
  void chat.loadOlder("t6");
  const second = callTo("/api/threads/t6/messages?limit=50&before=51");
  first.resolve([]);
  await settled();
  emit({ type: "message", message: message("t6-2", "t6", 2, text("edited")) });
  second.resolve([message("t6-2", "t6", 2, text("old"))]);
  await settled();
  expect(chat.windowOf(chat.useChat.getState(), "t6").messages.find((m) => m.id === "t6-2")?.parts).toEqual(text("edited"));
});

test("a photo that finishes uploading while the chat catches up isn't sent, and its upload is kept", async () => {
  await open("t7", []);
  chat.addPhotos("t7", [photo("p")]);
  chat.send("t7");
  await settled();
  hello();
  callTo("/api/upload").resolve([{ fileId: "f7" }]);
  await settled();
  expect(posted("t7")).toHaveLength(0);
  expect(outbox("t7")[0]).toMatchObject({ problem: "This chat is still catching up.", photos: [{ fileId: "f7" }] });
});

const bot = (id: string): Bot => ({ ...blankBot, id, createdAt: 1 });
const direct = (id: string, botId: string): Thread => ({ ...thread(id), kind: "direct", memberIds: [botId] });
const opened = () => navigate.mock.calls.map(([to]) => (typeof to === "string" ? to : to.params.id));

test("a slow new direct chat neither beats a later tap, nor comes back after it was deleted, missed a reconnect or belongs to an earlier pairing", async () => {
  useStore.setState({ bots: ["bot-a", "bot-b", "bot-c", "bot-d", "bot-e"].map(bot) });
  const first = chat.openDirect("bot-a");
  chat.openThread("t8");
  callTo("/api/bots/bot-a/direct").resolve(direct("direct-a", "bot-a"));
  await first;
  const second = chat.openDirect("bot-b");
  emit({ type: "thread.deleted", threadId: "direct-b" });
  callTo("/api/bots/bot-b/direct").resolve(direct("direct-b", "bot-b"));
  await second;
  const third = chat.openDirect("bot-c");
  hello();
  callTo("/api/bots/bot-c/direct").reject(new ApiError(0, "Can't reach your PC."));
  await third;
  const fourth = chat.openDirect("bot-e");
  apply({ type: "bot.deleted", botId: "bot-e" });
  callTo("/api/bots/bot-e/direct").resolve(direct("direct-e", "bot-e"));
  await fourth;
  expect(opened()).toEqual(["t8"]);
  expect(alerts).toEqual(["The chat was deleted on your PC. Try again.", "The connection to your PC dropped. Try again.", "It was deleted on your PC."]);
  expect(useStore.getState().threads.some((t) => t.id.startsWith("direct-"))).toBe(false);
  const fifth = chat.openDirect("bot-d");
  unpair();
  useStore.setState({ threads: [direct("direct-d", "bot-d")] });
  callTo("/api/bots/bot-d/direct").resolve(direct("direct-d", "bot-d"));
  await fifth;
  expect(opened()).toEqual(["t8"]);
});

test("a chat the phone already knows opens offline, but never over what was tapped right after it", async () => {
  useStore.setState({ connection: "offline", bots: [bot("bot-f")], threads: [direct("direct-f", "bot-f")] });
  await chat.openDirect("bot-f");
  expect(opened()).toEqual(["direct-f"]);
  const late = chat.openDirect("bot-f");
  chat.openScreen("/new-bot");
  await late;
  expect(opened()).toEqual(["direct-f", "/new-bot"]);
});

test("leaving a chat cancels the one still opening from it, without an alert", async () => {
  useStore.setState({ bots: [bot("bot-g")], threads: [] });
  await open("t11", []);
  const late = chat.openDirect("bot-g");
  leaveChat();
  hello();
  callTo("/api/bots/bot-g/direct").reject(new ApiError(0, "Can't reach your PC."));
  await late;
  const next = chat.openDirect("bot-g");
  callTo("/api/bots/bot-g/direct").resolve(direct("direct-g", "bot-g"));
  await next;
  expect(alerts).toEqual([]);
  expect(opened()).toEqual(["direct-g"]);
});

async function makeBot(id: string, meanwhile: () => void) {
  const starting = chat.startBot({ ...blankBot, id }).catch((e: Error) => e.message);
  meanwhile();
  callTo("/api/bots").resolve(bot(id));
  await settled();
  return starting;
}

test("a new bot's late answer never opens its chat or reaches the lists, and only says why while New bot still waits for it", async () => {
  useStore.setState({ connection: "connected", bots: [], threads: [] });
  expect(await makeBot("new-1", () => chat.openThread("t9"))).toBeNull();
  expect(await makeBot("new-2", () => apply({ type: "bot.deleted", botId: "new-2" }))).toMatch(/deleted/);
  expect(await makeBot("new-3", hello)).toMatch(/dropped/);
  expect(await makeBot("new-3", () => (hello(), callTo("/api/bots").reject(new ApiError(0, "Can't reach your PC."))))).toMatch(/dropped/);
  expect(await makeBot("new-4", unpair)).toBeNull();
  expect(await makeBot("new-9", () => (chat.openScreen("/pc"), callTo("/api/bots").reject(new ApiError(0, "Can't reach your PC."))))).toBeNull();
  expect(calls.some((c) => c.path.endsWith("/direct"))).toBe(false);
  expect(useStore.getState().bots).toEqual([]);
  for (const [id, meanwhile, said] of [
    ["new-5", () => apply({ type: "bot.deleted", botId: "new-5" }), "It was deleted on your PC."],
    ["new-6", unpair, null],
    ["new-10", hello, "The connection to your PC dropped. Try again."],
  ] as const) {
    const starting = makeBot(id, () => {});
    await settled();
    meanwhile();
    callTo(`/api/bots/${id}/direct`).resolve(direct(`direct-${id}`, id));
    expect(await starting).toBe(said);
  }
  expect(useStore.getState().threads).toEqual([]);
});

test("a tap on Start chat in the moment the connection drops asks the PC for nothing", async () => {
  useStore.setState({ connection: "connecting" });
  expect(await chat.startBot({ ...blankBot, id: "new-0" }).catch((e: Error) => e.message)).toMatch(/dropped/);
  expect(calls).toHaveLength(0);
});

test("a bot and chat already in the lists don't open once the connection dropped, and then the PC says which chat is the bot's", async () => {
  useStore.setState({ connection: "connected", bots: [bot("new-7")], threads: [direct("direct-7", "new-7"), thread("t12")] });
  expect(await makeBot("new-7", hello)).toMatch(/dropped/);
  const again = makeBot("new-7", () => {});
  await settled();
  callTo("/api/bots/new-7/direct").resolve(direct("direct-7b", "new-7"));
  expect(await again).toBe("direct-7b");
  expect(useStore.getState().threads.map((t) => t.id)).toEqual(["direct-7b", "t12"]);
});

test("when the PC says a bot is deleted, it leaves the list and a late update can't put it back, unless a reconnect brought a newer one", async () => {
  useStore.setState({ connection: "connected", bots: [bot("bot-h"), bot("bot-i"), bot("bot-j")], threads: [] });
  const gone = new ApiError(410, "It was deleted on your PC.");
  const tapped = chat.openDirect("bot-h");
  callTo("/api/bots/bot-h/direct").reject(gone);
  await tapped;
  apply({ type: "bot", bot: bot("bot-h") });
  const missed = chat.openDirect("bot-i");
  hello();
  callTo("/api/bots/bot-i/direct").reject(gone);
  await missed;
  expect(alerts).toEqual(["It was deleted on your PC.", "The connection to your PC dropped. Try again."]);
  expect(await makeBot("bot-j", () => callTo("/api/bots").reject(gone))).toBe(gone.message);
  expect(useStore.getState().bots.map((b) => b.id)).toEqual(["bot-i"]);
  calls = [];
  expect(await chat.startBot({ ...blankBot, id: "bot-j" }).catch((e: Error) => e.message)).toBe(gone.message);
  expect(calls).toHaveLength(0);
  reset({ phase: "unpaired" });
  expect(wasDeleted("bot-j")).toBe(false);
});

test("only a deleted bot uses up its id: a deleted chat doesn't, and a try with a used id asks the PC for nothing", async () => {
  useStore.setState({ connection: "connected", bots: [], threads: [] });
  const statusOf = (id: string) => chat.startBot({ ...blankBot, id }).then(() => null, (e: ApiError) => e.status);
  const first = statusOf("new-8");
  callTo("/api/bots").resolve(bot("new-8"));
  await settled();
  emit({ type: "thread.deleted", threadId: "direct-8" });
  callTo("/api/bots/new-8/direct").resolve(direct("direct-8", "new-8"));
  expect(await first).toBe(0);
  apply({ type: "bot.deleted", botId: "new-8" });
  calls = [];
  expect(await statusOf("new-8")).toBe(410);
  expect(calls).toHaveLength(0);
});

test("handing back settles only the card the screen was opened from, and only once the PC has the screen back", async () => {
  const marked = () => calls.filter((c) => c.path.endsWith("/screen")).map((c) => c.path);
  const card = { messageId: "older", partIndex: 1 };
  await chat.finishHandOver("t9", "a", "browser", async () => false, card);
  expect(marked()).toEqual([]);
  expect(alerts).toHaveLength(1);
  const done = chat.finishHandOver("t9", "a", "browser", async () => true, card);
  await settled();
  const { path, body, reject } = callTo("/api/messages/older/screen");
  expect({ path, body }).toEqual({ path: "/api/messages/older/screen", body: { partIndex: 1, outcome: "done", released: true } });
  reject(new ApiError(409, "closed"));
  await done;
  expect(marked()).toHaveLength(1);
  expect(calls.some((c) => c.path.includes("/api/threads/t9/messages"))).toBe(false);
  expect(alerts).toHaveLength(1);
});

test("without a card, handing back looks for the request in the whole chat before it gives the screen back", async () => {
  let released = false;
  const done = chat.finishHandOver("t9", "a", "browser", async (after) => {
    await after;
    return (released = true);
  });
  await settled();
  expect(released).toBe(false);
  callTo("/api/threads/t9/messages").resolve([message("asked", "t9", 1, [{ type: "screen", botId: "a", reason: "Sign in" }])]);
  await settled();
  expect(released).toBe(true);
  callTo("/api/messages/asked/screen").resolve({ ok: true });
  await done;
});
