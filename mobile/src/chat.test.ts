import { beforeEach, expect, mock, test } from "bun:test";
import * as React from "react";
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
const forgotten: (() => void)[] = [];
const listeners: ((event: ServerEvent) => void)[] = [];
const navigate = mock((_: { params: { id: string } }) => {});

mock.module("react", () => ({ ...React, default: React, useCallback: <T>(f: T) => f }));
mock.module("react-native", () => ({ Alert: { alert: () => {} }, AppState: { currentState: "active", addEventListener: () => {} } }));
mock.module("expo-router", () => ({ router: { navigate }, useFocusEffect: (effect: () => void) => effect() }));
mock.module("expo-file-system", () => ({ File: class {} }));
mock.module("./files", () => ({ clearFiles: () => {} }));
mock.module("./api", () => ({
  ApiError,
  isPicture: () => false,
  api: (path: string, options: { body?: unknown } = {}) => new Promise((resolve, reject) => calls.push({ path, body: options.body, resolve, reject })),
}));
mock.module("./connection", () => ({
  currentPairing: () => {
    const mine = pairing;
    return () => mine === pairing;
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
}));

const chat = await import("./chat");
const { useStore } = await import("./store");

const emit = (event: ServerEvent) => listeners.forEach((listener) => listener(event));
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

test("a send started before pairing with another PC never reaches the new PC", async () => {
  await open("t1", []);
  const photo = (key: string) => ({ key, uri: `file:///${key}.png`, name: `${key}.png`, type: "image/png", width: 1, height: 1 });
  chat.addPhotos("t1", [photo("one"), photo("two")]);
  chat.setText("t1", "Look");
  const sending = chat.send("t1");
  pairing++;
  forgotten.forEach((listener) => listener());
  callTo("/api/upload").resolve([{ fileId: "f1" }]);
  expect(await sending).toBe(false);
  expect(calls.filter((c) => c.path === "/api/upload")).toHaveLength(1);
  expect(posted("t1")).toHaveLength(0);
  expect(chat.useChat.getState().drafts).toEqual({});
});

test("after a lost answer, sending again waits for the reloaded chat, which shows the message already arrived", async () => {
  await open("t2", []);
  chat.setText("t2", "Hi");
  const first = chat.send("t2");
  await settled();
  posted("t2")[0]!.reject(new ApiError(0, "Can't reach your PC."));
  expect(await first).toBe(false);
  emit({ type: "hello" } as ServerEvent);
  expect(await chat.send("t2")).toBe(false);
  expect(posted("t2")).toHaveLength(1);
  expect(draft("t2").text).toBe("Hi");
  callTo("/api/threads/t2/messages?limit=50").resolve([message("m1", "t2", 1, [{ type: "text", text: "Hi" }], "user")]);
  await settled();
  expect(draft("t2").text).toBe("");
});

test("a typed answer stays with its question; once that question closes, the next send is a plain message", async () => {
  await open("t3", [question("qa", "t3", 1), question("qb", "t3", 2)]);
  chat.pickCard("t3", { messageId: "qa", partIndex: 0 });
  chat.setText("t3", "Saturday");
  emit({ type: "message", message: question("qa", "t3", 1, 1) });
  expect(await chat.send("t3")).toBe(false);
  expect(calls.some((c) => c.path.includes("/answer"))).toBe(false);
  expect(draft("t3").text).toBe("Saturday");
  void chat.send("t3");
  await settled();
  expect(posted("t3")[0]!.body).toEqual({ text: "Saturday", fileIds: [] });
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

test("a slow new direct chat neither beats a later tap nor comes back after it was deleted", async () => {
  const first = chat.openDirect("bot-a");
  chat.openThread("t5");
  callTo("/api/bots/bot-a/direct").resolve(thread("direct-a"));
  await first;
  expect(navigate.mock.calls.map(([to]) => to.params.id)).toEqual(["t5"]);
  const second = chat.openDirect("bot-b");
  emit({ type: "thread.deleted", threadId: "direct-b" });
  callTo("/api/bots/bot-b/direct").resolve(thread("direct-b"));
  await second;
  expect(navigate.mock.calls.map(([to]) => to.params.id)).toEqual(["t5"]);
  expect(useStore.getState().threads.some((t) => t.id === "direct-a" || t.id === "direct-b")).toBe(false);
});
