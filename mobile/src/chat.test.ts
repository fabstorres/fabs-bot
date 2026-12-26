import { beforeEach, expect, mock, test } from "bun:test";
import * as React from "react";
import { blankBot } from "../../shared/templates";
import type { Message, MessagePart, ServerEvent, Thread } from "../../shared/types";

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
const navigate = mock((_: { params: { id: string } }) => {});

mock.module("react", () => ({ ...React, default: React, useCallback: <T>(f: T) => f }));
mock.module("react-native", () => ({ Alert: { alert: () => {} }, AppState: { currentState: "active", addEventListener: () => {} } }));
mock.module("expo-router", () => ({ router: { navigate }, useFocusEffect: (effect: () => void) => effect() }));
mock.module("expo-file-system", () => ({ File: class {} }));
mock.module("expo", () => ({ uuid: { v4: () => crypto.randomUUID() } }));
mock.module("./files", () => ({ clearFiles: () => {}, shareDeskFile: () => {} }));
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
const { useStore } = await import("./store");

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

async function open(threadId: string, messages: Message[], unread = 0) {
  useStore.setState({ connection: "connected", threads: [...useStore.getState().threads, thread(threadId, unread)] });
  chat.useOpenChat(threadId);
  callTo(`/api/threads/${threadId}/messages?limit=50`).resolve(messages);
  await settled();
}

beforeEach(() => {
  calls = [];
  navigate.mockClear();
});

const text = (t: string): MessagePart[] => [{ type: "text", text: t }];
const page = (threadId: string) => Array.from({ length: 50 }, (_, i) => message(`${threadId}-${i + 51}`, threadId, i + 51, text(`${i + 51}`)));
const photo = (key: string) => ({ key, uri: `file:///${key}.png`, name: `${key}.png`, type: "image/png", width: 1, height: 1 });

test("a send started before pairing with another PC never reaches the new PC", async () => {
  await open("t1", []);
  chat.addPhotos("t1", [photo("one"), photo("two")]);
  chat.setText("t1", "Look");
  const sending = chat.send("t1");
  unpair();
  callTo("/api/upload").resolve([{ fileId: "f1" }]);
  expect(await sending).toBe(false);
  expect(calls.filter((c) => c.path === "/api/upload")).toHaveLength(1);
  expect(posted("t1")).toHaveLength(0);
  expect(chat.useChat.getState().drafts).toEqual({});
});

test("after a lost answer, sending again reuses the message id, and a page holding that id clears the draft", async () => {
  await open("t2", []);
  chat.setText("t2", "Hi");
  const first = chat.send("t2");
  await settled();
  posted("t2")[0]!.reject(new ApiError(0, "Can't reach your PC."));
  expect(await first).toBe(false);
  void chat.send("t2");
  await settled();
  const [a, b] = posted("t2").map((c) => (c.body as { id: string }).id);
  expect(typeof a).toBe("string");
  expect(b).toBe(a!);
  posted("t2")[1]!.reject(new ApiError(0, "Can't reach your PC."));
  hello();
  callTo("/api/threads/t2/messages?limit=50").resolve([message(a!, "t2", 1, text("Hi"), "user")]);
  await settled();
  expect(draft("t2").text).toBe("");
});

test("a Something else pick stays with its question even when that question closes before the first keystroke", async () => {
  await open("t3", [question("qa", "t3", 1), question("qb", "t3", 2)]);
  chat.pickCard("t3", { messageId: "qa", partIndex: 0 });
  emit({ type: "message", message: question("qa", "t3", 1, 1) });
  chat.setText("t3", "Saturday");
  const first = chat.send("t3");
  await settled();
  callTo("/api/messages/qa/answer").reject(new ApiError(400, "can't answer that"));
  expect(await first).toBe(false);
  expect(calls.some((c) => c.path === "/api/messages/qb/answer")).toBe(false);
  expect(draft("t3").text).toBe("Saturday");
  void chat.send("t3");
  await settled();
  expect(posted("t3")[0]!.body).toEqual({ id: draft("t3").id, text: "Saturday", fileIds: [] });
});

test("an empty box keeps a question only after Something else: clearing the text or answering by option lets go of it", async () => {
  await open("t10", [question("qa", "t10", 1)]);
  chat.setText("t10", "x");
  chat.setText("t10", "");
  emit({ type: "message", message: question("qb", "t10", 2) });
  chat.setText("t10", "Sat");
  expect(draft("t10").card).toEqual({ messageId: "qb", partIndex: 0 });
  chat.setText("t10", "");
  chat.pickCard("t10", { messageId: "qb", partIndex: 0 });
  const answering = chat.answer(question("qb", "t10", 2), 0, { option: 0 });
  callTo("/api/messages/qb/answer").resolve({ ok: true });
  await answering;
  expect(draft("t10").card).toBe(undefined);
});

test("a send its live copy confirmed stays sent when its answer fails, and text typed meanwhile is the next draft", async () => {
  await open("t9", []);
  chat.setText("t9", "First");
  void chat.send("t9");
  await settled();
  chat.setText("t9", "Second");
  const sent = posted("t9")[0]!;
  emit({ type: "message", message: message((sent.body as { id: string }).id, "t9", 1, text("First"), "user") });
  sent.reject(new ApiError(0, "Can't reach your PC."));
  await settled();
  expect(chat.useChat.getState().notices.t9 ?? null).toBe(null);
  expect(draft("t9").text).toBe("Second");
});

test("a chat is only marked read once its messages loaded", async () => {
  useStore.setState({ connection: "connected", threads: [...useStore.getState().threads, thread("t4", 1)] });
  chat.useOpenChat("t4");
  callTo("/api/threads/t4/messages?limit=50").reject(new ApiError(0, "Can't reach your PC."));
  await settled();
  expect(calls.some((c) => c.path === "/api/threads/t4/read")).toBe(false);
  void chat.loadNewest("t4");
  callTo("/api/threads/t4/messages?limit=50").resolve([]);
  await settled();
  expect(calls.some((c) => c.path === "/api/threads/t4/read")).toBe(true);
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
  const sending = chat.send("t7");
  hello();
  callTo("/api/upload").resolve([{ fileId: "f7" }]);
  expect(await sending).toBe(false);
  expect(posted("t7")).toHaveLength(0);
  expect(draft("t7").photos[0]?.fileId).toBe("f7");
});

test("a slow new direct chat neither beats a later tap, nor comes back after it was deleted, missed a reconnect or belongs to an earlier pairing", async () => {
  const first = chat.openDirect("bot-a");
  chat.openThread("t8");
  callTo("/api/bots/bot-a/direct").resolve(thread("direct-a"));
  await first;
  const second = chat.openDirect("bot-b");
  emit({ type: "thread.deleted", threadId: "direct-b" });
  callTo("/api/bots/bot-b/direct").resolve(thread("direct-b"));
  await second;
  const third = chat.openDirect("bot-c");
  hello();
  callTo("/api/bots/bot-c/direct").resolve(thread("direct-c"));
  await third;
  expect(navigate.mock.calls.map(([to]) => to.params.id)).toEqual(["t8"]);
  expect(useStore.getState().threads.some((t) => t.id.startsWith("direct-"))).toBe(false);
  const fourth = chat.openDirect("bot-d");
  unpair();
  useStore.setState({ threads: [thread("direct-d")] });
  callTo("/api/bots/bot-d/direct").resolve(thread("direct-d"));
  await fourth;
  expect(navigate.mock.calls.map(([to]) => to.params.id)).toEqual(["t8"]);
});

async function makeBot(id: string, meanwhile: () => void) {
  const starting = chat.startBot(blankBot, new Set()).catch((e: Error) => e.message);
  callTo("/api/bots").resolve([]);
  await settled();
  meanwhile();
  callTo("/api/bots").resolve({ ...blankBot, id });
  return starting;
}

test("a new bot's late answer never opens its chat or reaches the lists, and only says so while New bot still waits for it", async () => {
  useStore.setState({ connection: "connected" });
  expect(await makeBot("new-1", () => chat.openThread("t9"))).toBeNull();
  expect(await makeBot("new-2", () => emit({ type: "bot.deleted", botId: "new-2" }))).toMatch(/dropped/);
  expect(await makeBot("new-3", hello)).toMatch(/dropped/);
  expect(await makeBot("new-4", unpair)).toBeNull();
  expect(calls.some((c) => c.path.endsWith("/direct"))).toBe(false);
  expect(useStore.getState().bots).toEqual([]);
  const starting = makeBot("new-6", () => {});
  await settled();
  await settled();
  unpair();
  callTo("/api/bots/new-6/direct").resolve(thread("direct-6"));
  expect(await starting).toBeNull();
  expect(useStore.getState().threads.some((t) => t.id === "direct-6")).toBe(false);
});

test("after a lost answer, trying again asks the PC for its bots, because the live list can miss the one it made", async () => {
  useStore.setState({ connection: "connected" });
  const before = new Set<string>();
  const first = chat.startBot(blankBot, before).catch(() => null);
  callTo("/api/bots").resolve([]);
  await settled();
  callTo("/api/bots").reject(new ApiError(0, "Can't reach your PC."));
  await first;
  const again = chat.startBot(blankBot, before);
  callTo("/api/bots").resolve([{ ...blankBot, id: "new-5" }]);
  await settled();
  callTo("/api/bots/new-5/direct").resolve(thread("direct-5"));
  expect(await again).toBe("direct-5");
  expect(calls.filter((c) => c.path === "/api/bots" && c.body)).toHaveLength(1);
});

test("no bot is made when the connection drops while the PC lists its bots", async () => {
  useStore.setState({ connection: "connected" });
  const starting = chat.startBot(blankBot, new Set()).catch((e: Error) => e.message);
  useStore.setState({ connection: "connecting" });
  callTo("/api/bots").resolve([]);
  expect(await starting).toMatch(/dropped/);
  expect(calls).toHaveLength(1);
});
