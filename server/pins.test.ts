import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const scratch = mkdtempSync(join(tmpdir(), "fabs-pins-test-"));
process.env.FABS_DATA_DIR = join(scratch, "data");
process.env.FABS_WORK_ROOT = join(scratch, "work");
const db = await import("./db");

test("pins keep the order they were pinned in, also when pinned twice, and forget what was deleted", () => {
  const groups = ["One", "Two", "Three"].map((title) => db.createThread("group", [], title).id);
  const [one, two, three] = groups as [string, string, string];
  for (const id of [three, one, two, three]) db.setPinned(id, true);
  expect(db.listPins()).toEqual([three, one, two]);
  db.deleteThread(one);
  expect(db.listPins()).toEqual([three, two]);
  expect(db.setPinned(three, false)).toEqual([two]);
});
