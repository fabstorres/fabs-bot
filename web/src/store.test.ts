import { afterEach, expect, spyOn, test } from "bun:test";
import type { Message, Thread } from "../../shared/types";
import { apply, markUnread, retryDelay, useStore } from "./store";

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
  const reply = (id: string, seq: number) => ({ id, threadId: "t", seq, author: "bot", parts: [], status: "done" }) as unknown as Message;
  const [seen, missed] = [reply("seen", 1), reply("missed", 2)];
  Object.assign(globalThis, { document: { hasFocus: () => true } });
  const fetched = spyOn(globalThis, "fetch").mockImplementation((async (path: string) => {
    if (path.endsWith("/read")) throw new Error("offline");
    return Response.json([seen, missed]);
  }) as unknown as typeof fetch);
  useStore.setState({ loaded: true, openThreadId: "t", messages: { t: [] } });
  apply({ type: "message", message: seen });
  apply({ type: "hello", bots: [], statuses: [], threads: [{ id: "t", unread: 2, firstUnreadId: "seen" } as Thread], links: [], screens: [], chromium: true, computers: [] });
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
  const thread = (unread: number, firstUnreadId?: string) => ({ id: "kept", unread, firstUnreadId }) as Thread;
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
