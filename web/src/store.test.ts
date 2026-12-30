import { expect, test } from "bun:test";
import { openDirect, retryDelay, startCreating, useStore } from "./store";

test("the first retry waits 1–2 s and no retry waits past the 5 min cap", () => {
  expect(retryDelay(0, 0)).toBe(1_000);
  expect(retryDelay(0, 1)).toBe(2_000);
  expect(retryDelay(7, 1)).toBe(256_000);
  expect(retryDelay(8, 0)).toBe(150_000);
  expect(retryDelay(8, 1)).toBe(300_000);
  expect(retryDelay(40, 1)).toBe(300_000);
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
