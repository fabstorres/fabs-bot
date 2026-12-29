import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { lookup } from "node:dns/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Subprocess } from "bun";
import { openQuestion } from "../../shared/questions";
import type { Bot, Device, HostInfo, Message, PairingLink, Routine, Thread } from "../../shared/types";

const mobile = join(import.meta.dir, "..");
const root = join(mobile, "..");
const env = process.env;
const sim = env.FABS_E2E_SIM ?? "booted";
const port = Number(env.FABS_E2E_PORT ?? 4890);
const controlPort = Number(env.FABS_E2E_CONTROL_PORT ?? 4899);
const tailnetName = env.FABS_E2E_TAILNET_NAME ?? "pc.fabs-e2e.ts.net";
const tailnetIp = env.FABS_E2E_TAILNET_IP ?? "100.64.0.10";
const otherName = env.FABS_E2E_OTHER_NAME ?? "pc.fabs-e2e.test";
const machineName = "fabs-e2e";
const defaultOut = join(mobile, "e2e/out");
const out = resolve(env.FABS_E2E_OUT ?? defaultOut);
const outMark = join(out, ".fabs-e2e-out");
const flow = env.FABS_E2E_FLOW ?? join(mobile, "e2e/flows/app.yaml");
const loopback = `http://127.0.0.1:${port}`;
const tailnet = `http://${tailnetName}:${port}`;

if (out !== defaultOut && existsSync(out) && readdirSync(out).length > 0 && !existsSync(outMark)) {
  console.error(`${out} already has files this harness didn't make. Pick an empty or new folder for FABS_E2E_OUT.`);
  process.exit(1);
}
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "screens"), { recursive: true });
writeFileSync(outMark, "");

const scratch = mkdtempSync(join(tmpdir(), "fabs-e2e-"));
const workRoot = join(scratch, "work");

let failures = 0;

const record = (ok: boolean, line: string) => {
  appendFileSync(join(out, "checks.txt"), `${ok ? "ok  " : "FAIL"} ${line}\n`);
  if (!ok) failures++;
  return ok;
};

const check = (ok: boolean, line: string) => {
  if (!record(ok, line)) throw new Error(line);
};

const run = (cmd: string[], stdin?: string) => {
  const result = Bun.spawnSync(cmd, { stdin: stdin === undefined ? "ignore" : Buffer.from(stdin), stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) throw new Error(`${cmd.slice(0, 3).join(" ")} failed: ${result.stderr.toString().trim()}`);
  return result.stdout.toString();
};

async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${loopback}${path}`, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!res.ok) throw new Error(`${method} ${path} answered ${res.status}`);
  return res.json() as Promise<T>;
}

let server: Subprocess | null = null;

async function startServer() {
  const child = Bun.spawn(["bun", "server/index.ts"], {
    cwd: root,
    env: {
      ...env,
      PATH: `${join(mobile, "e2e/stand-ins")}:${env.PATH}`,
      FABS_PORT: String(port),
      FABS_DATA_DIR: join(scratch, "data"),
      FABS_WORK_ROOT: workRoot,
      CLAUDE_CONFIG_DIR: join(scratch, "claude"),
      FABS_E2E_TAILNET_NAME: tailnetName,
      FABS_E2E_TAILNET_IP: tailnetIp,
      FABS_E2E_WORK_MS: "10000",
      FABS_E2E_PAGE: `http://127.0.0.1:${controlPort}/page`,
      FABS_E2E_FORM: `http://127.0.0.1:${controlPort}/form`,
    },
    stdout: Bun.file(join(out, `server-${Date.now()}.log`)),
    stderr: "inherit",
  });
  server = child;
  for (let i = 0; i < 120; i++) {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error(`the server this run started stopped, maybe another server already uses port ${port}`);
    const host = await fetch(`${loopback}/api/host`).then((r) => (r.ok ? (r.json() as Promise<HostInfo>) : null), () => null);
    if (host && host.workRoot !== workRoot) throw new Error(`a server this run didn't start answers on port ${port}`);
    const ready = host !== null && (await fetch(`${tailnet}/api/host`).then((r) => r.status === 401, () => false));
    if (ready) return;
    await Bun.sleep(500);
  }
  throw new Error("the server did not answer on the tailnet name");
}

async function stopServer() {
  server?.kill("SIGTERM");
  await server?.exited;
  server = null;
}

async function preflight() {
  for (const name of [tailnetName, otherName]) {
    const { address } = await lookup(name, { family: 4 });
    check(address === tailnetIp, `${name} resolves to the stand-in Tailscale address`);
  }
  await startServer();
  check((await api<HostInfo>("GET", "/api/host")).hostname === machineName, `this computer is named ${machineName}, so no real machine name shows in the screenshots`);
  check((await fetch(`${loopback}/api/bots`)).status === 200, "the PC itself is trusted over 127.0.0.1, so the app must never use it");
  check((await fetch(`${tailnet}/api/bots`)).status === 401, "without a token the API refuses requests to the tailnet name");
  check((await fetch(`${tailnet}/api/bots`, { headers: { Authorization: "Bearer made-up" } })).status === 401, "a made-up token is refused too");
  const standIn = join(mobile, "e2e/stand-ins/claude");
  await api("PUT", "/api/providers/claude", { binaryPath: standIn });
  const providers = await api<{ id: string; path: string | null }[]>("GET", "/api/providers?refresh");
  check(providers.find((p) => p.id === "claude")?.path === standIn, "bots run the stand-in claude, not a real agent CLI");
  const scripts = join(root, ".claude/skills/verify-fabs-bot/scripts");
  await api("PUT", "/api/providers/codex", { binaryPath: join(scripts, "limit-cli"), env: { FABS_LIMIT_CLI: "codex" } });
  await api("PUT", "/api/providers/agy", { binaryPath: join(scripts, "agy-usage-cli"), env: { FABS_AGY_USAGE: "signed-out" } });
}

const MODEL = "claude-haiku-5-5";

const SEED: Partial<Bot>[] = [
  { name: "Design", label: "Proposes UI", shape: "blob", color: "#111111", role: "Sketches screens and flows" },
  { name: "Inbox Triage", label: "Email", shape: "square", color: "#7A7A7A", role: "Sorts email and drafts replies" },
  { name: "UX Research", label: "Challenges assumptions before anything gets built", shape: "pill", color: "#FF9500", role: "Digs into questions" },
  { name: "Weekend Trip and Restaurant Planner for the Whole Family", label: "Travel", shape: "flower", color: "#FF2E93", role: "Plans trips" },
  { name: "Meal Prep", label: "Meal prepping", shape: "triangle", color: "#00C060", role: "Plans the week's meals" },
];

const botByName = async (name: string) => {
  const bot = (await api<Bot[]>("GET", "/api/bots")).find((b) => b.name === name);
  if (!bot) throw new Error(`no bot named ${name}`);
  return bot;
};

async function say(name: string, text: string) {
  const bot = await botByName(name);
  const thread = await api<Thread>("POST", `/api/bots/${bot.id}/direct`);
  await api("POST", `/api/threads/${thread.id}/messages`, { text });
}

async function seed() {
  const chief = await botByName("Chief of Staff");
  await api("PUT", `/api/bots/${chief.id}`, { label: "Mornings", model: MODEL });
  const bots = [];
  for (const bot of SEED) bots.push(await api<Bot>("POST", "/api/bots", { ...bot, provider: "claude", model: MODEL }));
  const [design, , research] = bots;
  const group = await api<Thread>("POST", "/api/threads", { botIds: [research!.id, design!.id, chief.id] });
  await api("POST", `/api/threads/${group.id}/messages`, { text: "@Design sketch the welcome screen [work]" });
  await say("Meal Prep", "Plan meals for the week [work]");
  await say("UX Research", "Find out why people stop during sign-up [ask]");
  for (let i = 0; i < 60; i++) {
    const threads = await api<Thread[]>("GET", "/api/threads");
    if (threads.filter((t) => /^(Done|I found)/.test(t.preview)).length === 3) {
      for (const name of ["Chief of Staff", "Design", "Inbox Triage", SEED[3]!.name!]) {
        const bot = await botByName(name);
        const thread = await api<Thread>("POST", `/api/bots/${bot.id}/direct`);
        await api("POST", `/api/threads/${thread.id}/read`);
      }
      return;
    }
    await Bun.sleep(500);
  }
  throw new Error("the seeded bot turns did not finish");
}

const directOf = async (name: string) => api<Thread>("POST", `/api/bots/${(await botByName(name)).id}/direct`);
const messagesOf = async (name: string) => api<Message[]>("GET", `/api/threads/${(await directOf(name)).id}/messages`);
const textOf = (m: Message | undefined) => m?.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n") ?? "";

async function settled(what: string, test: () => Promise<boolean>) {
  for (let i = 0; i < 40 && !(await test()); i++) await Bun.sleep(250);
  record(await test(), what);
}

const replied = async (bot: string, text: string) => {
  const last = (await messagesOf(bot)).at(-1);
  return last?.author === "bot" && last.status !== "streaming" && textOf(last) === text;
};

async function untilReply(bot: string, text: string) {
  for (let i = 0; i < 300 && !(await replied(bot, text)); i++) await Bun.sleep(100);
}

async function longChat() {
  const bot = await api<Bot>("POST", "/api/bots", { name: "Long Chat", label: "Paging", shape: "egg", color: "#3B82F6", role: "Answers every message", provider: "claude", model: MODEL });
  const thread = await directOf(bot.name);
  const greeting = (await messagesOf(bot.name))[0]!;
  await api("POST", `/api/messages/${greeting.id}/answer`, { partIndex: greeting.parts.findIndex((p) => p.type === "question"), option: 0 });
  await untilReply(bot.name, "Done. The summary is ready for you.");
  for (let n = 1; n <= 70; n++) {
    await api("POST", `/api/threads/${thread.id}/messages`, { text: `Message ${n} [now]` });
    await untilReply(bot.name, `Reply ${n}`);
  }
  await api("POST", `/api/threads/${thread.id}/read`);
}

async function addPhoto() {
  const png = join(scratch, "photo.png");
  const heic = join(scratch, "photo.heic");
  run(["xcrun", "simctl", "io", sim, "screenshot", "--type=png", png]);
  run(["sips", "-s", "format", "heic", png, "--out", heic]);
  run(["xcrun", "simctl", "addmedia", sim, heic]);
}

async function sentPhoto(bot: string) {
  const part = (await messagesOf(bot)).findLast((m) => m.author === "user")?.parts.find((p) => p.type === "file");
  return part?.type === "file" ? part : undefined;
}

async function checkPhoto(bot: string) {
  for (let i = 0; i < 120 && !(await sentPhoto(bot)); i++) await Bun.sleep(250);
  const file = await sentPhoto(bot);
  const bytes = file ? Buffer.from(await (await fetch(`${loopback}/files/${file.fileId}`)).arrayBuffer()) : Buffer.alloc(0);
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const png = bytes.subarray(1, 4).toString() === "PNG";
  record(jpeg || png, `the photo reached the PC as ${file?.name ?? "nothing"}, a JPEG or PNG, not HEIC`);
}

async function decide(bot: string, decision: string) {
  const approval = (await messagesOf(bot)).flatMap((m) => m.parts).find((p) => p.type === "approval" && !p.decision);
  if (approval?.type !== "approval") throw new Error(`no approval waiting in ${bot}`);
  await api("POST", `/api/approvals/${approval.requestId}`, { decision });
}

const PAGE = `<!doctype html><title>Garden plan</title>
<style>body{margin:0;height:100vh;display:grid;grid-template-rows:auto 1fr;font:28px system-ui;background:#fff;color:#1c3b2a}header{background:#1f7a4d;color:#fff;padding:28px 40px;font-weight:600}main{padding:40px;font-size:40px}</style>
<header>Garden plan</header><main>Beds watered: <b>0</b></main>
<script>let n = 0; setInterval(() => (document.querySelector("b").textContent = ++n), 3000)</script>`;

let formState: Record<string, unknown> = {};
let otherViewer: WebSocket | null = null;

async function controlFromPc(name: string) {
  const viewer = new WebSocket(`${loopback.replace("http", "ws")}/screen?bot=${(await botByName(name)).id}`);
  otherViewer = viewer;
  const mine = await new Promise<boolean>((resolve) => {
    viewer.onopen = () => viewer.send(JSON.stringify({ type: "take" }));
    viewer.onclose = () => resolve(false);
    viewer.onmessage = ({ data }) => {
      const message = typeof data === "string" ? JSON.parse(data) : null;
      if (message?.type === "control") resolve(message.mine);
    };
  });
  record(mine, `the PC has control of ${name}'s screen`);
}

async function seedDesk(name: string) {
  const bot = await botByName(name);
  mkdirSync(join(bot.cwd, "Sketches/Old ones"), { recursive: true });
  writeFileSync(join(bot.cwd, "Sketches/Welcome screen.md"), "# Welcome screen\n");
  writeFileSync(join(bot.cwd, "A very long file name that a bot could give to its notes about the welcome screen.md"), "Notes\n");
  for (const [title, cron] of [["Morning sketches", "0 8 * * 1-5"], ["Tidy the sketches folder", "30 16 1 * *"]]) {
    await api("POST", "/api/routines", { botId: bot.id, name: title, cron, prompt: `${title} [now]` });
  }
}

const routineNamed = async (name: string) => (await api<Routine[]>("GET", "/api/routines")).find((r) => r.name === name);

let lastOtherCode = "";

async function pairingLink(kind: string) {
  const { url } = await api<PairingLink>("POST", "/api/pairing-links");
  const link = new URL(url);
  if (kind === "ip") link.hostname = tailnetIp;
  if (kind === "other") {
    link.hostname = otherName;
    lastOtherCode = link.searchParams.get("code")!;
  }
  if (kind === "outside") link.hostname = "192.0.2.10";
  if (kind === "outside" || kind === "bogus") link.searchParams.set("code", "not-a-real-code");
  if (kind === "closed") link.port = String(port + 7);
  if (kind === "used") await redeem(link.searchParams.get("code")!);
  return link.toString();
}

const pairAs = (userAgent: string, code: string) => fetch(`${tailnet}/pair`, { method: "POST", headers: { "Content-Type": "application/json", "User-Agent": userAgent }, body: JSON.stringify({ code }) });

async function redeem(code: string) {
  const res = await pairAs("fabs-e2e", code);
  if (res.ok) await removeDevices((d) => d.label === "Browser");
  return res.status;
}

async function removeDevices(which: (d: Device) => boolean) {
  for (const d of (await api<Device[]>("GET", "/api/devices")).filter(which)) await api("DELETE", `/api/devices/${d.id}`);
}

const deviceLabels = async () => (await api<Device[]>("GET", "/api/devices")).map((d) => d.label);

async function pairLaptop() {
  const link = new URL(await pairingLink("name"));
  await pairAs("Firefox/140.0 (X11; Linux x86_64)", link.searchParams.get("code")!);
  record((await deviceLabels()).includes("Firefox on Linux"), "a second device is paired as Firefox on Linux");
}

async function screen() {
  const file = join(scratch, "screen.png");
  run(["xcrun", "simctl", "io", sim, "screenshot", "--type=png", file]);
  return Buffer.from(await Bun.file(file).arrayBuffer());
}

async function setTextSize(size: string) {
  const before = await screen();
  run(["xcrun", "simctl", "ui", sim, "content_size", size]);
  await Bun.sleep(2000);
  record(!before.equals(await screen()), `the screenshot changed at the ${size} text size without a relaunch; whether the text grew is a visual check`);
}

async function checkFixedTheme() {
  const screens: Buffer[] = [];
  for (const mode of ["dark", "light"]) {
    run(["xcrun", "simctl", "ui", sim, "appearance", mode]);
    await Bun.sleep(1500);
    screens.push(await screen());
  }
  record(screens[0]!.equals(screens[1]!), "a chosen Light or Dark stays when the iPhone switches its own");
}

async function shoot(name: string) {
  for (const mode of ["light", "dark"]) {
    run(["xcrun", "simctl", "ui", sim, "appearance", mode]);
    await Bun.sleep(1500);
    run(["xcrun", "simctl", "io", sim, "screenshot", "--type=png", join(out, "screens", `${name}-${mode}.png`)]);
  }
  run(["xcrun", "simctl", "ui", sim, "appearance", "light"]);
  await Bun.sleep(1000);
}

const actions: Record<string, (q: URLSearchParams) => Promise<unknown>> = {
  paste: async (q) => run(["xcrun", "simctl", "pbcopy", sim], q.get("kind") === "not-fabs" ? "https://example.com/hello" : await pairingLink(q.get("kind")!)),
  "ats-check": async () => check((await redeem(lastOtherCode)) === 200, "the app refused plain HTTP to a name outside Tailscale before sending the code: it still worked afterwards"),
  "app-paired": async () => {
    const labels = await deviceLabels();
    check(labels.length === 1 && labels[0] === "App on iPhone", "the PC lists the iPhone as App on iPhone, so its User-Agent arrived");
  },
  "app-gone": async () => {
    for (let i = 0; i < 20 && (await api<Device[]>("GET", "/api/devices")).length > 0; i++) await Bun.sleep(250);
    check((await api<Device[]>("GET", "/api/devices")).length === 0, "disconnecting in the app removed the device on the PC");
  },
  say: (q) => say(q.get("bot")!, q.get("text")!),
  rename: async (q) => api("PUT", `/api/bots/${(await botByName(q.get("bot")!)).id}`, { name: q.get("to") }),
  "server-stop": stopServer,
  "server-start": startServer,
  "pair-laptop": pairLaptop,
  "laptop-gone": () => settled("removing a device in the app removed only that one on the PC", async () => (await deviceLabels()).join() === "App on iPhone"),
  "fixed-theme": checkFixedTheme,
  "remove-devices": () => removeDevices(() => true),
  empty: async () => {
    for (const thread of await api<Thread[]>("GET", "/api/threads")) await api("DELETE", `/api/threads/${thread.id}`);
    for (const bot of await api<Bot[]>("GET", "/api/bots")) await api("DELETE", `/api/bots/${bot.id}`);
  },
  "text-size": (q) => setTextSize(q.get("size")!),
  shoot: (q) => shoot(q.get("name")!),
  "long-chat": async () => void longChat().catch((e: Error) => console.error(e.message)),
  "add-photo": addPhoto,
  "seed-desk": (q) => seedDesk(q.get("bot")!),
  "check-routine": (q) => settled(`${q.get("name")} is ${q.get("enabled") === "true" ? "on" : "off"} on the PC`, async () => String((await routineNamed(q.get("name")!))?.enabled) === q.get("enabled")),
  "check-ran": (q) => settled(`Run now ran ${q.get("name")} on the PC`, async () => !!(await routineNamed(q.get("name")!))?.lastRunAt),
  "check-form": (q) => settled(`the page on the bot's screen has ${q.get("field")} "${q.get("value")}"`, async () => String(formState[q.get("field")!]) === q.get("value")),
  "check-form-photo": () => settled("the photo picked on the iPhone is in the page's file field", async () => /\.(jpe?g|png)$/.test(String(formState.photo))),
  "pc-control": (q) => controlFromPc(q.get("bot")!),
  "pc-hand-back": async () => otherViewer?.close(),
  decide: (q) => decide(q.get("bot")!, q.get("decision")!),
  "answer-on-pc": async (q) => {
    const open = openQuestion(await messagesOf(q.get("bot")!));
    if (!open) throw new Error(`${q.get("bot")} has no open question`);
    await api("POST", `/api/messages/${open.message.id}/answer`, { partIndex: open.index, option: Number(q.get("option")) });
  },
  "check-new-bot": async (q) => {
    const made = (await api<Bot[]>("GET", "/api/bots")).filter((b) => b.name === q.get("name"));
    const right = made.every((b) => b.shape === q.get("shape") && b.color === q.get("color") && b.role === q.get("role"));
    record(made.length === 1 && right, `the PC has one ${q.get("name")}, with the shape, color and role picked on the iPhone`);
  },
  "check-look": async (q) => record((await botByName(q.get("name")!)).color === q.get("color"), `${q.get("name")} has the color picked on the iPhone`),
  "delete-bot": async (q) => api("DELETE", `/api/bots/${(await botByName(q.get("name")!)).id}`),
  "delete-chat": async (q) => api("DELETE", `/api/threads/${(await directOf(q.get("bot")!)).id}`),
  "wait-reply": (q) => settled(`${q.get("bot")} answered "${q.get("text")}"`, () => replied(q.get("bot")!, q.get("text")!)),
  "check-read": (q) => settled(`opening ${q.get("bot")} marks its chat read, new replies too`, async () => (await directOf(q.get("bot")!)).unread === 0),
  "check-sent": async (q) => {
    const sent = (await messagesOf(q.get("bot")!)).filter((m) => m.author === "user" && textOf(m) === q.get("text"));
    record(sent.length === 1, `"${q.get("text")}" reached the PC exactly once`);
  },
  "check-photo": (q) => checkPhoto(q.get("bot")!),
  "check-stopped": async (q) => {
    const reply = (await messagesOf(q.get("bot")!)).findLast((m) => m.author === "bot");
    record(reply?.status === "error" && !textOf(reply).includes("very end"), "Stop ended the reply early");
  },
  "check-clipboard": async (q) => record(run(["xcrun", "simctl", "pbpaste", sim]).includes(q.get("text")!), `copying a message put "${q.get("text")}" on the clipboard`),
};

const control = Bun.serve({
  hostname: "127.0.0.1",
  port: controlPort,
  idleTimeout: 120,
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/form") return new Response(Bun.file(join(mobile, "e2e/form.html")));
    if (url.pathname === "/form-state") {
      formState = (await req.json()) as Record<string, unknown>;
      return Response.json({ ok: true });
    }
    if (url.pathname === "/page") return new Response(PAGE, { headers: { "Content-Type": "text/html; charset=utf-8" } });
    const action = actions[url.pathname.slice(1)];
    if (!action) return new Response("unknown action", { status: 404 });
    try {
      await action(url.searchParams);
      return Response.json({ ok: true });
    } catch (e) {
      return new Response((e as Error).message, { status: 500 });
    }
  },
});

let code = 1;
try {
  writeFileSync(join(out, "checks.txt"), "");
  await preflight();
  await seed();
  run(["xcrun", "simctl", "ui", sim, "content_size", "large"]);
  run(["xcrun", "simctl", "status_bar", sim, "override", "--time", "9:41", "--batteryState", "charged", "--batteryLevel", "100", "--wifiBars", "3", "--cellularBars", "4"]);
  const video = Bun.spawn(["xcrun", "simctl", "io", sim, "recordVideo", "--codec=h264", "--force", join(out, "run.mp4")], { stdout: "ignore", stderr: "ignore" });
  await Bun.sleep(2000);
  const maestro = Bun.spawn(
    ["maestro", "--device", sim, "test", flow, "--format", "junit", "--output", join(out, "maestro.xml"), "--test-output-dir", join(out, "maestro"), "-e", `CONTROL=http://127.0.0.1:${controlPort}`],
    { cwd: join(mobile, "e2e/flows"), stdout: "inherit", stderr: "inherit" },
  );
  code = await maestro.exited;
  video.kill("SIGINT");
  await video.exited;
} catch (e) {
  console.error((e as Error).message);
} finally {
  control.stop(true);
  await stopServer();
  rmSync(scratch, { recursive: true, force: true });
}
console.log(await Bun.file(join(out, "checks.txt")).text());
process.exit(code || Number(failures > 0));
