import { expect, test } from "bun:test";
import type { Message } from "../../shared/types";
import { EMPTY_WINDOW, mergeNewest, mergeOlder, upsertLive } from "./messages";

const msg = (id: string, seq: number, text = id, status: Message["status"] = "done"): Message => ({
  id,
  threadId: "t",
  seq,
  author: "bot",
  botId: "b",
  fromBotId: null,
  parts: [{ type: "text", text }],
  status,
  createdAt: seq,
});

const ids = (messages: Message[]) => messages.map((m) => m.id);

test("a reply that arrives live while the first page loads is kept once, in seq order", () => {
  const live = upsertLive(EMPTY_WINDOW, msg("c", 3), 2);
  const w = mergeNewest(live, [msg("a", 1), msg("b", 2), msg("c", 3, "older copy")], 1, 3);
  expect(ids(w.messages)).toEqual(["a", "b", "c"]);
  expect(w.messages[2]!.parts).toEqual([{ type: "text", text: "c" }]);
});

test("a live update newer than the page's snapshot beats the page's streaming copy", () => {
  const before = mergeNewest(EMPTY_WINDOW, [msg("a", 1), msg("b", 2, "Wor", "streaming")], 0, 50);
  const live = upsertLive(before, msg("b", 2, "Working on it, done", "done"), 5);
  const w = mergeNewest(live, [msg("a", 1), msg("b", 2, "Working", "streaming")], 4, 50);
  expect(w.messages[1]!.status).toBe("done");
  expect(w.start).toBe(true);
});

test("after a reconnect, a message deleted while away goes even when a new message reused its seq", () => {
  const away = mergeNewest(EMPTY_WINDOW, [msg("a", 1), msg("b", 2), msg("gone", 3)], 0, 3);
  const w = mergeNewest(away, [msg("b", 2), msg("new", 3), msg("d", 4)], 1, 3);
  expect(ids(w.messages)).toEqual(["a", "b", "new", "d"]);
});

test("a full newest page that doesn't overlap what we had replaces it, so no gap is shown", () => {
  const old = mergeOlder(mergeNewest(EMPTY_WINDOW, [msg("c", 3), msg("d", 4)], 0, 2), [msg("a", 1)], 2);
  expect(old.start).toBe(true);
  const w = mergeNewest(old, [msg("y", 40), msg("z", 41)], 1, 2);
  expect(ids(w.messages)).toEqual(["y", "z"]);
  expect(w.start).toBe(false);
});

test("an older page skips messages already shown, and an empty page after a full one is the start", () => {
  const w = mergeNewest(EMPTY_WINDOW, [msg("c", 3), msg("d", 4)], 0, 2);
  const older = mergeOlder(w, [msg("b", 2), msg("c", 3)], 2);
  expect(ids(older.messages)).toEqual(["b", "c", "d"]);
  expect(older.start).toBe(false);
  expect(mergeOlder(older, [], 2).start).toBe(true);
});

test("a message deleted while a full page loads doesn't make that page look like the start", () => {
  const gone = new Set(["b"]);
  const w = mergeNewest(EMPTY_WINDOW, [msg("b", 2), msg("c", 3)], 0, 2, gone);
  expect(ids(w.messages)).toEqual(["c"]);
  expect(w.start).toBe(false);
  const older = mergeOlder(w, [msg("x", 0), msg("a", 1)], 2, new Set(["x"]));
  expect(ids(older.messages)).toEqual(["a", "c"]);
  expect(older.start).toBe(false);
});

test("after a reconnect, a live message isn't taken as proof that the old window joins the new page", () => {
  const before = mergeNewest(EMPTY_WINDOW, [msg("a", 1), msg("b", 2)], 0, 3);
  expect(before.start).toBe(true);
  const live = upsertLive({ ...before, stale: true }, msg("z", 71), 5);
  const w = mergeNewest(live, [msg("x", 69), msg("y", 70), msg("z", 71)], 6, 3);
  expect(ids(w.messages)).toEqual(["x", "y", "z"]);
  expect(w.start).toBe(false);
  expect(w.stale).toBe(false);
});

test("a live edit to a message above the loaded page waits until scrolling up, so older pages leave no gap", () => {
  const page = [msg("d", 4), msg("e", 5), msg("f", 6)];
  const loaded = upsertLive(mergeNewest(EMPTY_WINDOW, page, 0, 3), msg("a", 1, "edited"), 1);
  expect(ids(loaded.messages)).toEqual(["d", "e", "f"]);
  const loading = mergeNewest(upsertLive(EMPTY_WINDOW, msg("a", 1, "edited"), 1), page, 0, 3);
  expect(ids(loading.messages)).toEqual(["d", "e", "f"]);
  expect(ids(mergeOlder(loading, [msg("a", 1, "edited"), msg("b", 2), msg("c", 3)], 3).messages)).toEqual(["a", "b", "c", "d", "e", "f"]);
  const neverLoaded = upsertLive(upsertLive(EMPTY_WINDOW, msg("f", 6), 1), msg("a", 1, "edited"), 2);
  expect(ids(mergeNewest(neverLoaded, page, 3, 3).messages)).toEqual(["d", "e", "f"]);
});

test("a live edit that arrives while its older page is loading replaces the page's older copy", () => {
  const loaded = mergeNewest(EMPTY_WINDOW, [msg("c", 3), msg("d", 4)], 0, 2);
  const ended = msg("a", 1, "Continues at 3:00 PM", "done");
  expect(upsertLive(loaded, ended, 1)).toBe(loaded);
  const w = mergeOlder(loaded, [msg("a", 1, "Continues at 3:00 PM", "streaming"), msg("b", 2)], 2, undefined, { a: ended });
  expect(ids(w.messages)).toEqual(["a", "b", "c", "d"]);
  expect(w.messages[0]!.status).toBe("done");
});
