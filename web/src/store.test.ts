import { afterEach, expect, spyOn, test } from "bun:test";
import type { ServerEvent, Thread } from "../../shared/types";
import { apply, markRead, markUnread, openDirect, retryDelay, startCreating, useStore } from "./store";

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

test("while a mark as unread is on its way, a finishing reply doesn't clear it and a later read still wins", async () => {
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
  await markRead("t");
  accept();
  await marked;
  await Bun.sleep(0);
  expect(sent).toEqual(["unread", "read", "read"]);
  fetched.mockRestore();
});

test("a reconnect takes the unread line before anything marks the chat as read, and drops lists that may have gaps", async () => {
  Object.assign(globalThis, { document: { hasFocus: () => true } });
  const fetched = spyOn(globalThis, "fetch").mockImplementation((async () => Response.json([])) as unknown as typeof fetch);
  const chat = { id: "t", memberIds: [] as string[] } as unknown as Thread;
  useStore.setState({ openThreadId: "t", unreadFrom: undefined, messages: { t: [], other: [] } });
  apply({ type: "hello", bots: [], statuses: [], threads: [{ ...chat, unread: 1, firstUnreadId: "missed" }], links: [], screens: [], computers: [] } as unknown as ServerEvent);
  apply({ type: "thread", thread: { ...chat, unread: 0 } });
  await Bun.sleep(0);
  expect(useStore.getState().unreadFrom).toBe("missed");
  expect(Object.keys(useStore.getState().messages)).toEqual(["t"]);
  fetched.mockRestore();
});

test("a slow bot lookup never replaces a newer choice, and the last of two lookups wins", async () => {
  const answers: Record<string, () => void> = {};
  const real = { fetch: globalThis.fetch, history: globalThis.history, document: globalThis.document };
  const thread = (id: string) => ({ id, kind: "direct", memberIds: [id], updatedAt: 1, unread: 0 });
  const fetched = (path: string) => {
    const bot = /bots\/(.+)\/direct/.exec(path)?.[1];
    if (!bot) return Promise.resolve(Response.json([]));
    return new Promise<Response>((answer) => (answers[bot] = () => answer(Response.json(thread(bot)))));
  };
  const pages = {
    state: null as unknown,
    pushState(state: unknown) {
      this.state = state;
    },
    replaceState(state: unknown) {
      this.state = state;
    },
  };
  Object.assign(globalThis, { fetch: fetched, history: pages, document: { querySelector: () => null, hasFocus: () => true } });
  try {
    const late = openDirect("a");
    startCreating();
    answers.a!();
    await late;
    expect(useStore.getState()).toMatchObject({ creating: true, openThreadId: null });

    const first = openDirect("a");
    const last = openDirect("b");
    answers.a!();
    await first;
    expect(useStore.getState().creating).toBe(true);
    answers.b!();
    await last;
    expect(useStore.getState()).toMatchObject({ creating: false, openThreadId: "b" });
  } finally {
    Object.assign(globalThis, real);
  }
});
