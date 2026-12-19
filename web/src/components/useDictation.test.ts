import { expect, test } from "bun:test";
import { formatElapsed, joinTranscript } from "./useDictation";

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
