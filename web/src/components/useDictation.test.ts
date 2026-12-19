import { expect, test } from "bun:test";
import { createDictationController, formatElapsed, joinTranscript, type Recognition } from "./useDictation";

function fakeRecognition(overrides: Partial<Recognition> = {}) {
  const calls: string[] = [];
  const rec: Recognition = {
    continuous: false,
    interimResults: false,
    onresult: null,
    onerror: null,
    onend: null,
    start() {
      calls.push("start");
    },
    stop() {
      calls.push("stop");
    },
    abort() {
      calls.push("abort");
    },
    ...overrides,
  };
  return { rec, calls };
}

test("joinTranscript appends spoken segments to the draft without doubling spaces or losing line breaks", () => {
  expect(joinTranscript("", ["hello", " world"])).toBe("hello world");
  expect(joinTranscript("Remind me", ["to call", "  mom "])).toBe("Remind me to call mom");
  expect(joinTranscript("First line\n", ["second"])).toBe("First line\nsecond");
  expect(joinTranscript("Keep me ", [" ", ""])).toBe("Keep me ");
});

test("formatElapsed rolls seconds into minutes", () => {
  expect(formatElapsed(0)).toBe("0:00");
  expect(formatElapsed(59)).toBe("0:59");
  expect(formatElapsed(605)).toBe("10:05");
});

test("aborting on a manual edit after stop drops delayed final results", () => {
  const first = fakeRecognition();
  const texts: string[] = [];
  const ctrl = createDictationController({
    create: () => first.rec,
    onText: (t) => texts.push(t),
    onListening: () => {},
    onSeconds: () => {},
    onError: () => {},
  });
  ctrl.start("");
  first.rec.onresult?.({ results: [[{ transcript: "hello" }]] });
  ctrl.stop();
  ctrl.abort();
  first.rec.onresult?.({ results: [[{ transcript: "hello overwritten" }]] });
  expect(texts).toEqual(["hello"]);
});

test("start errors and onerror tear down listening state without waiting for onend", () => {
  const thrown = fakeRecognition({
    start() {
      throw new Error("boom");
    },
  });
  const states: boolean[] = [];
  const errors: string[] = [];
  let current = thrown.rec;
  const ctrl = createDictationController({
    create: () => current,
    onText: () => {},
    onListening: (v) => states.push(v),
    onSeconds: () => {},
    onError: (e) => errors.push(e),
  });
  ctrl.start("");
  expect(states.at(-1)).toBe(false);
  expect(errors).toEqual(["boom"]);

  const failed = fakeRecognition();
  current = failed.rec;
  ctrl.start("");
  expect(states.at(-1)).toBe(true);
  failed.rec.onerror?.({ error: "not-allowed" });
  expect(states.at(-1)).toBe(false);
  expect(errors).toEqual(["boom", "not-allowed"]);
});

test("starting immediately after stop before onend retires the previous session and starts fresh", () => {
  const first = fakeRecognition();
  const second = fakeRecognition();
  const queue = [first.rec, second.rec];
  const texts: string[] = [];
  const ctrl = createDictationController({
    create: () => queue.shift() ?? null,
    onText: (t) => texts.push(t),
    onListening: () => {},
    onSeconds: () => {},
    onError: () => {},
  });
  ctrl.start("");
  ctrl.stop();
  ctrl.start("draft");
  first.rec.onresult?.({ results: [[{ transcript: "stale" }]] });
  second.rec.onresult?.({ results: [[{ transcript: "fresh" }]] });
  expect(first.calls).toEqual(["start", "stop", "abort"]);
  expect(second.calls).toEqual(["start"]);
  expect(texts).toEqual(["draft fresh"]);
});
