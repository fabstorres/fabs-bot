import { afterEach, expect, spyOn, test } from "bun:test";
import type { Message, Thread } from "../../shared/types";
import { apply, markUnread, retryDelay, useStore } from "./store";

const reply = (id: string, seq: number) => ({ id, threadId: "t", seq, author: "bot", parts: [], status: "done" }) as unknown as Message;
const chat = (thread: Partial<Thread>) => ({ id: "t", memberIds: [] as string[], ...thread }) as Thread;
const hello = (thread: Partial<Thread>) => apply({ type: "hello", bots: [], statuses: [], threads: [chat(thread)], links: [], screens: [], chromium: true, computers: [] });

afterEach(() => {
  Reflect.deleteProperty(globalThis, "document");
});

test("the first retry waits 1–2 s and no retry waits past the 5 min cap", () => {
  expect(retryDelay(0, 0)).toBe(1_000);
  expect(retryDelay(0, 1)).toBe(2_000);
  expect(retryDelay(7, 1)).toBe(256_000);
  expect(retryDelay(8, 0)).toBe(150_000);
  expect(retryDelay(8, 1)).toBe(300_000);
  expect(retryDelay(40, 1)).toBe(300_000);
});

test("after a lost connection the unread line skips a reply that was seen, even if the PC never heard it was read", async () => {
  const [seen, missed] = [reply("seen", 1), reply("missed", 2)];
  Object.assign(globalThis, { document: { hasFocus: () => true } });
  const fetched = spyOn(globalThis, "fetch").mockImplementation((async (path: string) => {
    if (path.endsWith("/read")) throw new Error("offline");
    return Response.json([seen, missed]);
  }) as unknown as typeof fetch);
  useStore.setState({ loaded: true, openThreadId: "t", messages: { t: [] } });
  apply({ type: "message", message: seen });
  hello({ unread: 2, firstUnreadId: "seen" });
  await Bun.sleep(0);
  expect(useStore.getState().unreadFrom).toBe("missed");
  fetched.mockRestore();
});

test("a reply in an open chat that was marked as unread by hand leaves the mark, until the chat is read elsewhere", async () => {
  const reads: string[] = [];
  Object.assign(globalThis, { document: { hasFocus: () => true } });
  const fetched = spyOn(globalThis, "fetch").mockImplementation((async (path: string) => {
    if (path.endsWith("/read")) reads.push(path);
    return Response.json({});
  }) as unknown as typeof fetch);
  const thread = (unread: number, firstUnreadId?: string) => chat({ id: "kept", unread, firstUnreadId });
  useStore.setState({ openThreadId: "kept", threads: [thread(0)], messages: { kept: [] }, unreadFrom: undefined });
  await markUnread("kept");
  apply({ type: "thread", thread: thread(1) });
  apply({ type: "message", message: { id: "reply", threadId: "kept", seq: 1, author: "bot", parts: [], status: "done" } as unknown as Message });
  apply({ type: "thread", thread: thread(2, "reply") });
  expect(reads).toEqual([]);
  expect(useStore.getState().unreadFrom).toBe(undefined);
  apply({ type: "thread", thread: thread(0) });
  apply({ type: "thread", thread: thread(1, "next") });
  expect(reads).toEqual(["/api/threads/kept/read"]);
  fetched.mockRestore();
});

test("after a lost connection a seen reply that was deleted meanwhile doesn't move the unread line to old messages", async () => {
  const [old, gone] = [reply("old", 1), reply("gone", 2)];
  Object.assign(globalThis, { document: { hasFocus: () => true } });
  const fetched = spyOn(globalThis, "fetch").mockImplementation((async () => Response.json([old])) as unknown as typeof fetch);
  useStore.setState({ loaded: true, openThreadId: "t", messages: { t: [old] }, unreadFrom: undefined });
  apply({ type: "thread", thread: chat({ unread: 0 }) });
  apply({ type: "message", message: gone });
  hello({ unread: 1, firstUnreadId: "gone" });
  await Bun.sleep(0);
  expect(useStore.getState().unreadFrom).toBe(undefined);
  fetched.mockRestore();
});

test("a slow reply that was started before one I already read doesn't bring the unread line back", () => {
  Object.assign(globalThis, { document: { hasFocus: () => true } });
  const fetched = spyOn(globalThis, "fetch").mockImplementation((async () => Response.json({})) as unknown as typeof fetch);
  useStore.setState({ openThreadId: "t", messages: { t: [reply("fast", 2)] }, unreadFrom: undefined });
  apply({ type: "thread", thread: chat({ unread: 0 }) });
  apply({ type: "message", message: reply("slow", 1) });
  apply({ type: "thread", thread: chat({ unread: 1, firstUnreadId: "slow" }) });
  expect(useStore.getState().unreadFrom).toBe(undefined);
  fetched.mockRestore();
});
