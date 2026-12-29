import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Viewer } from "./screen";

const scratch = mkdtempSync(join(tmpdir(), "fabs-screen-test-"));
process.env.FABS_DATA_DIR = join(scratch, "data");
process.env.FABS_WORK_ROOT = join(scratch, "work");
process.env.FABS_CHROMIUM_SANDBOX ??= "0";
const screen = await import("./screen");

const page = join(scratch, "page.html");
writeFileSync(page, `<title>Launch</title><button onclick="document.title='clicked'">Go</button>`);
const viewer = (botId: string, deviceId: string | null = null): Viewer => ({ botId, deviceId, ready: true, pending: null, send() {} });
const listener = (botId: string, deviceId: string | null = null) => {
  const heard: boolean[] = [];
  const v: Viewer = { ...viewer(botId, deviceId), send: (d) => typeof d === "string" && d.includes('"control"') && heard.push(JSON.parse(d).mine) };
  screen.watchScreen(v);
  return { v, heard, say: (message: object) => screen.viewerMessage(v, JSON.stringify(message)) };
};
const refOf = (tree: string, name: string) => tree.match(new RegExp(`"${name}" \\[ref=(e\\d+)\\]`))![1]!;

test("a host with a port is an address, not a URL scheme", () => {
  expect(screen.normalizeUrl("localhost:5173/app")).toBe("http://localhost:5173/app");
  expect(screen.normalizeUrl("staging.example.com:8080")).toBe("https://staging.example.com:8080/");
  expect(() => screen.normalizeUrl("javascript:alert(1)")).toThrow();
});

test.skipIf(!screen.findChromium())(
  "the bot can neither act nor close its screen while the user has control, and leaving the viewer hands it back",
  async () => {
    const botId = crypto.randomUUID();
    const v = viewer(botId);
    screen.watchScreen(v);
    await screen.openPage(botId, `file://${page}`);
    const ref = refOf((await screen.readPage(botId, false)).tree, "Go");
    screen.viewerMessage(v, JSON.stringify({ type: "take" }));
    await expect(screen.click(botId, { ref })).rejects.toMatchObject({ code: "user_has_control" });
    await expect(screen.closeForBot(botId)).rejects.toMatchObject({ code: "user_has_control" });
    screen.unwatchScreen(v);
    await screen.click(botId, { ref });
    expect((await screen.readPage(botId, false)).title).toBe("clicked");
    await screen.closeScreen(botId);
  },
  60_000,
);

test.skipIf(!screen.findChromium())(
  "a ref read before the page changed is refused instead of clicking something else",
  async () => {
    const botId = crypto.randomUUID();
    await screen.openPage(botId, `file://${page}`);
    const ref = refOf((await screen.readPage(botId, false)).tree, "Go");
    await screen.openPage(botId, `file://${page}?again`);
    await expect(screen.click(botId, { ref })).rejects.toMatchObject({ code: "stale_ref" });
    await screen.closeScreen(botId);
  },
  60_000,
);

const keys = join(scratch, "keys.html");
writeFileSync(
  keys,
  `<title>Keys</title><textarea autofocus></textarea>
  <script>
    onkeyup = (e) => (document.title += " up:" + e.key);
    onmouseup = () => (document.title += " up:mouse");
    oninput = (e) => {
      for (const end = Date.now() + 200; Date.now() < end; );
      document.title = "typed:" + e.target.value;
    };
  </script>`,
);

test.skipIf(!screen.findChromium())(
  "a paired device's new connection takes control from its old one, which lets go of what it held and can close late, while other devices and the PC stay refused",
  async () => {
    const { subscribe } = await import("./bus");
    const botId = crypto.randomUUID();
    await screen.openPage(botId, `file://${keys}`);
    const [old, fresh, tablet, pc] = [listener(botId, "phone"), listener(botId, "phone"), listener(botId, "tablet"), listener(botId)];
    old.say({ type: "take" });
    old.say({ type: "mouse", action: "down", x: 600, y: 600 });
    old.say({ type: "key", action: "down", key: "Shift" });
    await Bun.sleep(500);
    const controllers: string[] = [];
    const stop = subscribe((e) => e.type === "screen" && e.screen.botId === botId && controllers.push(e.screen.controller));
    for (const { say } of [tablet, pc, fresh]) say({ type: "take" });
    expect([old, tablet, pc, fresh].map(({ heard }) => heard)).toEqual([[true, false], [false], [false], [true]]);
    screen.unwatchScreen(old.v);
    expect(new Set(controllers)).toEqual(new Set(["user"]));
    stop();
    fresh.say({ type: "release" });
    await until(() => fresh.heard.length === 2);
    expect((await screen.readPage(botId, false)).title).toBe("Keys up:mouse up:Shift");
    pc.say({ type: "take" });
    listener(botId).say({ type: "take" });
    expect(pc.heard).toEqual([false, true]);
    await screen.closeScreen(botId);
  },
  60_000,
);

test.skipIf(!screen.findChromium())(
  "handing back waits for the text a slow page is still taking in",
  async () => {
    const botId = crypto.randomUUID();
    await screen.openPage(botId, `file://${keys}`);
    const user = listener(botId);
    user.say({ type: "take" });
    for (const text of ["a", "b", "c", "d"]) user.say({ type: "text", text });
    user.say({ type: "release" });
    await Bun.sleep(100);
    await expect(screen.readPage(botId, false)).rejects.toMatchObject({ code: "user_has_control" });
    await until(() => user.heard.length === 2);
    expect((await screen.readPage(botId, false)).title).toBe("typed:abcd");
    await screen.closeScreen(botId);
  },
  60_000,
);

test.skipIf(!screen.findChromium())(
  "text a device queued isn't typed anymore once it has lost control",
  async () => {
    const botId = crypto.randomUUID();
    await screen.openPage(botId, `file://${keys}`);
    const removed = listener(botId, "phone");
    removed.say({ type: "take" });
    for (const text of ["a", "b", "c", "d"]) removed.say({ type: "text", text });
    screen.unwatchScreen(removed.v);
    await Bun.sleep(1_200);
    expect((await screen.readPage(botId, false)).title).not.toContain("b");
    await screen.closeScreen(botId);
  },
  60_000,
);

const form = join(scratch, "form.html");
writeFileSync(
  form,
  `<title>Form</title>
  <input id="cover" type="file" accept=".pdf,.txt" style="position:fixed;left:0;top:0;width:300px;height:60px">
  <button style="position:fixed;left:0;top:100px" onclick="document.getElementById('resume').click()">Upload resume</button>
  <input id="resume" type="file" hidden>
  <script>for (const i of document.querySelectorAll("input")) i.onchange = () => (document.title = i.id + ":" + [...i.files].map((f) => f.name));</script>`,
);
const cv = join(scratch, "cv.pdf");
writeFileSync(cv, "%PDF-1.4");
const old = join(scratch, "old.pdf");
writeFileSync(old, "%PDF-1.4");
const until = async (check: () => boolean) => {
  for (let i = 0; i < 100 && !check(); i++) await Bun.sleep(50);
};

test.skipIf(!screen.findChromium())(
  "a file picker opened while the user has control goes only to the controlling viewer, and a reply meant for an earlier picker can't fill a newer one",
  async () => {
    const { addFile } = await import("./db");
    const botId = crypto.randomUUID();
    const sent: string[] = [];
    const controller: Viewer = { ...viewer(botId), send: (d) => typeof d === "string" && sent.push(d) };
    const watcher: string[] = [];
    screen.watchScreen(controller);
    screen.watchScreen({ ...viewer(botId), send: (d) => typeof d === "string" && watcher.push(d) });
    await screen.openPage(botId, `file://${form}`);
    screen.viewerMessage(controller, JSON.stringify({ type: "take" }));
    const offers = () => sent.map((m) => JSON.parse(m)).filter((m) => m.type === "chooser" && m.chooser);
    for (const count of [1, 2]) {
      for (const action of ["down", "up"]) screen.viewerMessage(controller, JSON.stringify({ type: "mouse", action, x: 20, y: 20 }));
      await until(() => offers().length === count);
    }
    const [earlier, newer] = offers().map((m) => m.chooser);
    expect(newer).toMatchObject({ accept: ".pdf,.txt", multiple: false });
    expect(watcher.some((m) => m.includes("chooser"))).toBe(false);
    const stale = addFile({ thread_id: null, bot_id: null, path: old, name: "old.pdf", size: 8 });
    const file = addFile({ thread_id: null, bot_id: null, path: cv, name: "cv.pdf", size: 8 });
    screen.viewerMessage(controller, JSON.stringify({ type: "choose", id: earlier.id, fileIds: [stale.id] }));
    screen.viewerMessage(controller, JSON.stringify({ type: "choose", id: newer.id, fileIds: [file.id] }));
    await until(() => sent.some((m) => m.includes('"chooser":null')));
    expect(sent.some((m) => m.includes("That file picker is gone"))).toBe(true);
    screen.viewerMessage(controller, JSON.stringify({ type: "release" }));
    await until(() => screen.screenState(botId).controller === "bot");
    const page = await screen.readPage(botId, false);
    expect(page.title).toBe("cover:cv.pdf");
    expect(page.picker).toBe(false);
    await screen.closeScreen(botId);
  },
  60_000,
);

test.skipIf(!screen.findChromium())(
  "a single-file picker that survives a hash change refuses two files, and the bot can then fill it without a ref",
  async () => {
    const botId = crypto.randomUUID();
    await screen.openPage(botId, `file://${form}`);
    const ref = refOf((await screen.readPage(botId, false)).tree, "Upload resume");
    await expect(screen.upload(botId, [cv, page], { ref })).rejects.toMatchObject({ code: "one_file" });
    await screen.openPage(botId, `file://${form}#step2`);
    expect((await screen.readPage(botId, false)).picker).toBe(true);
    await screen.upload(botId, [cv], {});
    expect((await screen.readPage(botId, false)).title).toBe("resume:cv.pdf");
    await screen.closeScreen(botId);
  },
  60_000,
);

const counting = (botId: string) => {
  const v = {
    ...viewer(botId),
    pictures: 0,
    send(data: string | Uint8Array) {
      if (typeof data === "string") return;
      v.pictures++;
      screen.viewerMessage(v, JSON.stringify({ type: "ack" }));
    },
  };
  return v;
};

test.skipIf(!screen.findChromium())(
  "a viewer who joins while a page is loading keeps getting pictures",
  async () => {
    const moving = `<title>Moving</title><p></p><script>let n = 0; setInterval(() => (document.querySelector("p").textContent = ++n), 30)</script>`;
    const site = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(moving, { headers: { "Content-Type": "text/html" } }) });
    const botId = crypto.randomUUID();
    await screen.openPage(botId, `http://127.0.0.1:${site.port}`);
    for (let i = 0; i < 12; i++) {
      const v = counting(botId);
      const opening = screen.openPage(botId, `http://${i % 2 ? "127.0.0.1" : "localhost"}:${site.port}`);
      await Bun.sleep(i * 4);
      screen.watchScreen(v);
      await opening;
      await until(() => v.pictures > 10);
      screen.unwatchScreen(v);
      expect(v.pictures).toBeGreaterThan(10);
    }
    await screen.closeScreen(botId);
    site.stop(true);
  },
  60_000,
);

test.skipIf(!screen.findChromium())(
  "when the first address only downloads a file, a waiting viewer still gets a picture",
  async () => {
    const site = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("zip", { headers: { "Content-Disposition": "attachment; filename=a.zip", "Content-Type": "application/zip" } }) });
    const botId = crypto.randomUUID();
    const v = counting(botId);
    screen.watchScreen(v);
    const failed = await screen.openPage(botId, `http://127.0.0.1:${site.port}`).catch((e: unknown) => e);
    expect(failed).toMatchObject({ code: "load_failed" });
    await until(() => v.pictures > 0);
    expect(v.pictures).toBeGreaterThan(0);
    await screen.closeScreen(botId);
    site.stop(true);
  },
  60_000,
);

test.skipIf(!screen.findChromium())(
  "while a reopened browser still loads, nobody gets the picture of the one that closed",
  async () => {
    const script = Promise.withResolvers<Response>();
    const scriptAsked = Promise.withResolvers<void>();
    const site = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch({ url }) {
        if (url.endsWith("/slow.js")) {
          scriptAsked.resolve();
          return script.promise;
        }
        return new Response(url.endsWith("/slow") ? `<script src="/slow.js"></script>` : "Hello", { headers: { "Content-Type": "text/html" } });
      },
    });
    const botId = crypto.randomUUID();
    const watching = () => {
      const got: (string | Uint8Array)[] = [];
      const v: Viewer = { ...viewer(botId), send: (d) => got.push(d) };
      screen.watchScreen(v);
      return { v, got, hasPicture: () => got.some((d) => typeof d !== "string") };
    };
    try {
      const first = watching();
      await screen.openPage(botId, site.url.href);
      await until(() => !!first.v.pending);
      const last = first.v.pending;
      expect(last).not.toBeNull();
      await screen.closeScreen(botId);
      expect(first.v.pending).toBeNull();
      expect(first.got.at(-1)).toBe('{"type":"blank"}');
      first.got.length = 0;
      const opening = screen.openPage(botId, `${site.url}slow`);
      await scriptAsked.promise;
      const second = watching();
      screen.viewerMessage(first.v, JSON.stringify({ type: "ack" }));
      script.resolve(new Response(""));
      await opening;
      await until(() => first.hasPicture() && second.hasPicture());
      expect([first.hasPicture(), second.hasPicture()]).toEqual([true, true]);
      expect([...first.got, ...second.got].filter((d) => d === last)).toEqual([]);
    } finally {
      script.resolve(new Response(""));
      await screen.closeScreen(botId);
      site.stop(true);
    }
  },
  60_000,
);
