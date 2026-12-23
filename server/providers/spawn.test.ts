import { expect, spyOn, test } from "bun:test";
import { join } from "node:path";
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

test("stopping Fabs Bot wakes CLIs that wait for leftover programs at once", () => {
  const script = `
    const { killClis, spawnLines, startClisAfter } = await import(${JSON.stringify(join(import.meta.dir, "spawn.ts"))});
    startClisAfter(new Promise(() => {}));
    const run = spawnLines({ cmd: ["true"], cwd: "/", signal: new AbortController().signal, onLine() {} });
    void killClis("SIGTERM");
    console.log(await Promise.race([run.then(() => "started", (e) => e.constructor.name), Bun.sleep(2000).then(() => "still waiting")]));
  `;
  expect(Bun.spawnSync([process.execPath, "-e", script]).stdout.toString().trim()).toBe("ServerStopping");
}, 15_000);
