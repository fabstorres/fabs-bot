import { afterEach, expect, spyOn, test } from "bun:test";
import type { ServerEvent, Thread } from "../../shared/types";
import { apply, goBack, markRead, markUnread, openDirect, openNestedThread, openPage, openScreen, openThread, restoreView, retryDelay, startCreating, useStore } from "./store";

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
  const real = { fetch: globalThis.fetch, history: globalThis.history, document: globalThis.document, window: globalThis.window };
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
  Object.assign(globalThis, { fetch: fetched, history: pages, document: { querySelector: () => null, hasFocus: () => true }, window: { matchMedia: () => ({ matches: true }) } });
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

function fakeBrowser(wide: boolean) {
  const real = { fetch: globalThis.fetch, history: globalThis.history, document: globalThis.document, window: globalThis.window };
  const steps: unknown[] = [null];
  let at = 0;
  const go = (by: number) => {
    at += by;
    restoreView();
  };
  const history = {
    get state() {
      return steps[at];
    },
    replaceState: (state: unknown) => void (steps[at] = state),
    pushState: (state: unknown) => void steps.splice(++at, Infinity, state),
  };
  const navigation = {
    get canGoBack() {
      return at > 0;
    },
    get canGoForward() {
      return at < steps.length - 1;
    },
    back: () => go(-1),
    forward: () => go(1),
  };
  Object.assign(globalThis, {
    fetch: async () => Response.json([]),
    history,
    document: { hasFocus: () => true },
    window: { navigation, matchMedia: () => ({ matches: wide }) },
  });
  restoreView();
  useStore.setState({ loaded: true, bots: [], threads: ["a", "b", "c"].map((id) => ({ id, kind: "group", memberIds: ["bot"] }) as unknown as Thread) });
  return { navigation, restore: () => Object.assign(globalThis, real) };
}

const page = { fileId: "f", title: "Plan" };

test("closing a page ends in its own chat with the screen just opened, even if another chat took the step below it", () => {
  const { navigation, restore } = fakeBrowser(true);
  try {
    openThread("a");
    openPage(page);
    navigation.back();
    openThread("b");
    navigation.forward();
    expect(useStore.getState()).toMatchObject({ openThreadId: "a", page });
    openScreen("bot");
    expect(useStore.getState()).toMatchObject({ openThreadId: "a", page: null, screen: { botId: "bot" } });
    expect(navigation.canGoForward).toBe(false);
    navigation.back();
    expect(useStore.getState().openThreadId).toBe("b");
  } finally {
    restore();
  }
});

test("a deleted chat is skipped both ways, and Forward turns back when nothing comes after it", () => {
  const { navigation, restore } = fakeBrowser(true);
  try {
    openThread("a");
    openNestedThread("b");
    openNestedThread("c");
    useStore.setState({ threads: useStore.getState().threads.filter((t) => t.id !== "b") });
    navigation.back();
    expect(useStore.getState().openThreadId).toBe("a");
    navigation.forward();
    expect(useStore.getState().openThreadId).toBe("c");
    navigation.back();
    useStore.setState({ threads: useStore.getState().threads.filter((t) => t.id !== "c") });
    navigation.forward();
    expect(useStore.getState().openThreadId).toBe("a");
  } finally {
    restore();
  }
});

test("after a reload on a phone with a page open, Back from the next chat leads to the list", () => {
  const { navigation, restore } = fakeBrowser(false);
  try {
    openThread("a");
    openPage(page);
    useStore.setState({ loaded: false, openThreadId: null, page: null });
    apply({ type: "hello", bots: [], statuses: [], threads: useStore.getState().threads, links: [], screens: [], computers: [] } as unknown as ServerEvent);
    openThread("b");
    goBack();
    expect(useStore.getState().openThreadId).toBe(null);
    navigation.back();
    expect(useStore.getState().openThreadId).toBe("a");
  } finally {
    restore();
  }
});
