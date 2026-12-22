import { expect, spyOn, test } from "bun:test";
import { spawnLines, startClisAfter } from "./spawn";

test("a turn stopped while CLIs wait for leftover programs never starts its CLI", async () => {
  const spawn = spyOn(Bun, "spawn");
  const wait = Promise.withResolvers<void>();
  const stop = new AbortController();
  startClisAfter(wait.promise);
  try {
    const run = spawnLines({ cmd: ["true"], cwd: "/", signal: stop.signal, onLine() {} });
    stop.abort();
    wait.resolve();
    expect((await run).code).not.toBe(0);
    expect(spawn).not.toHaveBeenCalled();
  } finally {
    startClisAfter(Promise.resolve());
    spawn.mockRestore();
  }
});
