import { expect, test } from "bun:test";
import { at } from "./clock";

test("a timer that fires before its time only sets itself again, then runs once at the time", async () => {
  const start = Date.now();
  const runs: number[] = [];
  at(start + 150, () => runs.push(Date.now() - start), 20);
  await Bun.sleep(100);
  expect(runs).toEqual([]);
  await Bun.sleep(300);
  expect(runs).toHaveLength(1);
  expect(runs[0]).toBeGreaterThanOrEqual(150);
});
