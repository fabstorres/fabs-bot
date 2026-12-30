import { afterEach, expect, spyOn, test } from "bun:test";
import type { Thread } from "../../shared/types";
import { apply, markRead, markUnread, retryDelay, useStore } from "./store";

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

test("while a mark as unread is on its way, a finishing reply doesn't clear it and a later read waits for it", async () => {
  const sent: string[] = [];
  let accept = () => {};
  Object.assign(globalThis, { document: { hasFocus: () => true } });
  const fetched = spyOn(globalThis, "fetch").mockImplementation((async (path: string) => {
    sent.push(path.split("/").at(-1)!);
    if (path.endsWith("/unread")) await new Promise<void>((resolve) => (accept = resolve));
    return Response.json({});
  }) as unknown as typeof fetch);
  const chat = (thread: Partial<Thread>) => ({ id: "t", memberIds: [] as string[], ...thread }) as Thread;
  useStore.setState({ openThreadId: "t", threads: [chat({ unread: 0 })] });
  const marked = markUnread("t");
  apply({ type: "thread", thread: chat({ unread: 1, firstUnreadId: "reply" }) });
  expect(sent).toEqual(["unread"]);
  const read = markRead("t");
  await Bun.sleep(0);
  expect(sent).toEqual(["unread"]);
  accept();
  await Promise.all([marked, read]);
  expect(sent).toEqual(["unread", "read"]);
  fetched.mockRestore();
});
