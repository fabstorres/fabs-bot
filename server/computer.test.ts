import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chordCodes, strokesFor } from "./fake-input";
import type { Viewer } from "./screen";
import { DesktopWindow } from "./x11-desktop";

const scratch = mkdtempSync(join(tmpdir(), "fabs-computer-test-"));
process.env.FABS_DATA_DIR = join(scratch, "data");
process.env.FABS_WORK_ROOT = join(scratch, "work");
const computer = await import("./computer");

const SHIFT = 42;
const viewer = (botId: string, deviceId: string | null = null): Viewer => ({ botId, deviceId, ready: true, pending: null, send() {} });
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test("symbols and capitals are typed with shift on the US keymap, and line breaks press Enter", () => {
  expect(strokesFor("a?A\r\n")).toEqual([
    { code: 30, shift: false },
    { code: 53, shift: true },
    { code: 30, shift: true },
    { code: 28, shift: false },
  ]);
});

test("text with characters a US keyboard can't type is refused before anything is typed", () => {
  expect(() => strokesFor("ok café ✓")).toThrow(/"é", "✓"/);
});

test("a chord reads + as a key only at the end, and adds shift only for symbols", () => {
  expect(chordCodes("ctrl+shift+T")).toEqual([29, SHIFT, 20]);
  expect(chordCodes("ctrl++")).toEqual([29, SHIFT, 13]);
  expect(chordCodes("ctrl+?")).toEqual([29, SHIFT, 53]);
});

test.skipIf(computer.computerSupport() !== "ready")(
  "the bot can't act while the user has control, leaving the viewer hands it back, and closing ends programs whose launching shell already exited",
  async () => {
    const botId = crypto.randomUUID();
    const v = viewer(botId);
    computer.watchComputer(v);
    const started = await computer.openProgram(botId, "sleep 300 & echo $! > sleep.pid", scratch);
    expect(started.exitCode).toBe(0);
    computer.computerViewerMessage(v, JSON.stringify({ type: "take" }));
    await expect(computer.click(botId, 10, 10, "left", false)).rejects.toMatchObject({ code: "user_has_control" });
    await expect(computer.closeForBot(botId)).rejects.toMatchObject({ code: "user_has_control" });
    computer.unwatchComputer(v);
    expect(new TextDecoder().decode((await computer.screenshot(botId)).subarray(1, 4))).toBe("PNG");
    const sleeper = Number(await Bun.file(join(scratch, "sleep.pid")).text());
    expect(alive(sleeper)).toBe(true);
    const group = readFileSync(`/proc/${sleeper}/stat`, "utf8").split(") ")[1]!.split(" ")[2]!;
    const runtime = readdirSync(process.env.XDG_RUNTIME_DIR!)
      .map((d) => join(process.env.XDG_RUNTIME_DIR!, d, "apps"))
      .find((apps) => existsSync(apps) && readFileSync(apps, "utf8").split("\n").includes(group));
    expect(runtime).toBeDefined();
    await computer.closeComputer(botId);
    expect(alive(sleeper)).toBe(false);
    expect(existsSync(runtime!)).toBe(false);
    expect(existsSync(computer.computerDir(botId))).toBe(true);
  },
  60_000,
);

test.skipIf(computer.computerSupport() !== "ready")(
  "taking control stops the bot partway through typing instead of after it",
  async () => {
    const botId = crypto.randomUUID();
    const v = viewer(botId);
    computer.watchComputer(v);
    await computer.openProgram(botId, "true", scratch);
    const startedAt = Date.now();
    const typing = computer.typeText(botId, "a".repeat(400));
    await Bun.sleep(150);
    computer.computerViewerMessage(v, JSON.stringify({ type: "take" }));
    await expect(typing).rejects.toMatchObject({ code: "user_has_control" });
    expect(Date.now() - startedAt).toBeLessThan(1_500);
    computer.unwatchComputer(v);
    await computer.closeComputer(botId);
  },
  60_000,
);

test.skipIf(computer.computerSupport() !== "ready")(
  "a paired device's new connection takes control from its old one, and handing back waits for text that's still being typed, but leaving doesn't",
  async () => {
    const botId = crypto.randomUUID();
    const [old, fresh, tablet, pc] = [viewer(botId, "phone"), viewer(botId, "phone"), viewer(botId, "tablet"), viewer(botId)];
    const say = (v: Viewer, message: object) => computer.computerViewerMessage(v, JSON.stringify(message));
    const controller = () => computer.computerState(botId).controller;
    const paste = { type: "text", text: "a".repeat(100) };
    await computer.openProgram(botId, "true", scratch);
    say(old, { type: "take" });
    say(old, paste);
    for (const v of [tablet, pc]) say(v, { type: "take" });
    say(tablet, { type: "release" });
    expect(controller()).toBe("user");
    say(fresh, { type: "take" });
    computer.unwatchComputer(old);
    expect(controller()).toBe("user");

    say(fresh, paste);
    const startedAt = Date.now();
    say(fresh, { type: "release" });
    await expect(computer.screenshot(botId)).rejects.toMatchObject({ code: "user_has_control" });
    while (controller() === "user") await Bun.sleep(10);
    expect(Date.now() - startedAt).toBeGreaterThan(800);

    say(fresh, { type: "take" });
    say(fresh, paste);
    say(fresh, { type: "release" });
    computer.unwatchComputer(fresh);
    expect(controller()).toBe("bot");
    await computer.closeComputer(botId);
  },
  60_000,
);

test.skipIf(computer.computerSupport() !== "ready")(
  "closing a computer while it starts shuts it down once it's up",
  async () => {
    const botId = crypto.randomUUID();
    const opening = computer.openProgram(botId, "true", scratch).catch((e) => e);
    expect(await computer.closeComputer(botId)).toBe(true);
    expect(await opening).toMatchObject({ code: "off" });
    expect(computer.isComputerOn(botId)).toBe(false);
  },
  60_000,
);

test.skipIf(computer.desktopKind() !== "xfce")(
  "a program without the bot's X cookie can't connect to its Xfce computer, even as the same user",
  async () => {
    const botId = crypto.randomUUID();
    await computer.openProgram(botId, "echo $DISPLAY > display.txt", scratch);
    const display = (await Bun.file(join(scratch, "display.txt")).text()).trim();
    await expect(DesktopWindow.open(display, 1, 1)).rejects.toThrow("Authorization required");
    await computer.closeComputer(botId);
  },
  60_000,
);

test.skipIf(computer.desktopKind() !== "xfce")(
  "when the Xfce computer's X server dies, a waiting action fails, the computer closes and cleans up without touching the X socket of a computer that took its display number, and computer_open starts a new one",
  async () => {
    const botId = crypto.randomUUID();
    await computer.openProgram(botId, "echo $XDG_RUNTIME_DIR > runtime.txt", scratch);
    const runtime = (await Bun.file(join(scratch, "runtime.txt")).text()).trim();
    const ownXwayland = (pid: string) => {
      try {
        return readFileSync(`/proc/${pid}/comm`, "utf8") === "Xwayland\n" && readFileSync(`/proc/${pid}/environ`, "utf8").split("\0").includes(`XDG_RUNTIME_DIR=${runtime}`);
      } catch {
        return false;
      }
    };
    const xwayland = readdirSync("/proc").find(ownXwayland);
    const waiting = computer.openProgram(botId, "sleep 30", scratch);
    process.kill(Number(xwayland), "SIGKILL");
    const other = crypto.randomUUID();
    const otherOpen = computer.openProgram(other, "echo $DISPLAY > other-display.txt", scratch);
    await expect(waiting).rejects.toMatchObject({ code: "capture_failed" });
    await otherOpen;
    await Bun.sleep(2_000);
    const otherDisplay = (await Bun.file(join(scratch, "other-display.txt")).text()).trim();
    expect(existsSync(`/tmp/.X11-unix/X${otherDisplay.slice(1)}`)).toBe(true);
    await computer.closeComputer(other);
    expect(computer.computerState(botId).status).toBe("closed");
    await expect(computer.screenshot(botId)).rejects.toMatchObject({ code: "off" });
    expect(existsSync(runtime)).toBe(false);
    expect((await computer.openProgram(botId, "true", scratch)).exitCode).toBe(0);
    await computer.closeComputer(botId);
  },
  60_000,
);
