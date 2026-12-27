import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { isCardAnswer } from "../../../shared/questions";
import type { Bot, HostInfo, Message, MessagePart, PairingLink, ServerEvent, Thread } from "../../../shared/types";
import { EMPTY_WINDOW, mergeNewest, mergeOlder, PAGE_SIZE, removeMessage, upsertLive, type Window } from "../../../mobile/src/messages";
import { buildRows } from "../../../mobile/src/rows";

const port = Number(process.env.FABS_CHECK_PORT ?? 4937);
const origin = `http://127.0.0.1:${port}`;
const phoneHost = `pc.fabs-check.test:${port}`;
const standIn = join(import.meta.dir, "../../../mobile/e2e/stand-ins/claude");
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAGAAAABACAIAAABqVuVZAAAAhElEQVR42u3XwQ0AEBBFwS1VU/pRgJ7oAIlwYJJ3/snObaPlmFcXenQnAAECBAgQIECAAAECBOgE0MfHr+wAAgQIECBAgAABAgQI0BEgz6pvHhAgQIAAAQIECBAgQNeBoiSNQgAIECBAgAABAiRAgAABAgQIECABAgQIECBAgAAJEKC9OhK2kz8+8JOPAAAAAElFTkSuQmCC",
  "base64",
);

let failures = 0;
const check = (ok: boolean, line: string) => {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${line}`);
};

async function pc<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${origin}${path}`, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!res.ok) throw new Error(`PC ${method} ${path} answered ${res.status}`);
  return res.json() as Promise<T>;
}

let token = "";
const phoneHeaders = () => ({ Host: phoneHost, "User-Agent": "FabsBotApp/0.1.0 (iPhone; iOS 26.2)", Authorization: `Bearer ${token}` });
const phone = (path: string, init: RequestInit = {}) => fetch(`${origin}${path}`, { ...init, headers: { ...phoneHeaders(), ...init.headers } });
const phonePost = (path: string, body: unknown) => phone(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

async function phoneJson<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await phone(path, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!res.ok) throw new Error(`phone ${method} ${path} answered ${res.status}`);
  return res.json() as Promise<T>;
}

async function until<T>(what: string, get: () => Promise<T | undefined | null | false>, ms = 30_000): Promise<T> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await get();
    if (value) return value;
    await Bun.sleep(150);
  }
  throw new Error(`timed out waiting for ${what}`);
}

let chat: Window = EMPTY_WINDOW;
let watching = "";
let clock = 0;
const events: ServerEvent[] = [];
let socket: WebSocket | null = null;

function onEvent(event: ServerEvent) {
  events.push(event);
  if (event.type === "message" && event.message.threadId === watching) chat = upsertLive(chat, event.message, ++clock);
  if (event.type === "message.deleted" && event.threadId === watching) chat = removeMessage(chat, event.messageId);
}

function connect() {
  const before = events.length;
  socket = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: phoneHeaders() });
  socket.onmessage = (e) => onEvent(JSON.parse(String(e.data)) as ServerEvent);
  return until("hello", async () => events.slice(before).find((e) => e.type === "hello"));
}

async function loadNewest() {
  const startedAt = clock;
  const page = await phoneJson<Message[]>("GET", `/api/threads/${watching}/messages?limit=${PAGE_SIZE}`);
  chat = mergeNewest(chat, page, startedAt);
}

async function loadOlder() {
  const page = await phoneJson<Message[]>("GET", `/api/threads/${watching}/messages?limit=${PAGE_SIZE}&before=${chat.messages[0]!.seq}`);
  chat = mergeOlder(chat, page, PAGE_SIZE);
}

async function sameAsPc(what: string) {
  const full = await pc<Message[]>("GET", `/api/threads/${watching}/messages`);
  const ids = chat.messages.map((m) => m.id);
  check(new Set(ids).size === ids.length && ids.join() === full.map((m) => m.id).join(), `${what}: the app holds all ${full.length} messages once, in order`);
}

const all = (threadId: string) => pc<Message[]>("GET", `/api/threads/${threadId}/messages`);
const last = (ms: Message[]) => ms[ms.length - 1];
const textOf = (m: Message | undefined) => m?.parts.flatMap((p) => (p.type === "text" ? [p.text.trim()] : [])).join(" ") ?? "";
const partOf = <K extends MessagePart["type"]>(ms: Message[], type: K) =>
  ms.flatMap((m) => m.parts.map((part, index) => ({ m, part, index }))).filter((x): x is { m: Message; part: Extract<MessagePart, { type: K }>; index: number } => x.part.type === type);

const replied = (threadId: string, test: (text: string) => boolean, what: string) =>
  until(what, async () => {
    const ms = await all(threadId);
    const m = last(ms);
    return m?.author === "bot" && m.status !== "streaming" && test(textOf(m)) && ms;
  });

const send = (threadId: string, text: string, fileIds?: string[]) => phoneJson<Message>("POST", `/api/threads/${threadId}/messages`, { text, fileIds });
const direct = (bot: Bot) => phoneJson<Thread>("POST", `/api/bots/${bot.id}/direct`);
const newBot = (name: string) => pc<Bot>("POST", "/api/bots", { name, role: "Helps with checks", provider: "claude", model: "claude-haiku-5-5", shape: "blob", color: "#7A7A7A" });

console.log("# Throwaway server");
const scratchRoot = process.env.FABS_CHECK_WORK_ROOT;
const host = await pc<HostInfo>("GET", "/api/host");
const throwaway = !!scratchRoot && resolve(scratchRoot) !== join(homedir(), "FabsBot") && resolve(host.workRoot) === resolve(scratchRoot);
check(throwaway, "the server on this port works in FABS_CHECK_WORK_ROOT, a scratch folder, so this run may change its settings");
if (!throwaway) process.exit(1);

await pc("PUT", "/api/providers/claude", { binaryPath: standIn });
for (const bot of await pc<Bot[]>("GET", "/api/bots")) await pc("PUT", `/api/bots/${bot.id}`, { model: "claude-haiku-5-5" });
const [longBot, helper, planner, inbox] = [await newBot("Long Chat"), await newBot("Helper"), await newBot("Trip Planner"), await newBot("Inbox Triage")];
check((await pc<Bot[]>("GET", "/api/bots")).every((b) => b.model === "claude-haiku-5-5"), "every bot in this run uses claude-haiku-5-5 and the stand-in claude");

console.log("\n# Pairing");
check((await fetch(`${origin}/api/bots`, { headers: { Host: phoneHost } })).status === 401, "a request for the PC's network name without a token is refused (401)");
const { url } = await pc<PairingLink>("POST", "/api/pairing-links");
const paired = await fetch(`${origin}/pair`, {
  method: "POST",
  headers: { Host: phoneHost, "User-Agent": phoneHeaders()["User-Agent"], "Content-Type": "application/json" },
  body: JSON.stringify({ code: new URL(url).searchParams.get("code") }),
});
token = ((await paired.json()) as { token: string }).token;
check(paired.status === 200 && !!token, "the app pairs over POST /pair and gets a token");
check((await phone("/api/bots")).status === 200, "the same request with the bearer token works");
check((await connect()).type === "hello", "the websocket opens with the bearer token and starts with hello");

console.log("\n# Long chat, newest first");
const longThread = await direct(longBot);
for (let n = 1; n <= 70; n++) {
  await send(longThread.id, `Message ${n} [now]`);
  await replied(longThread.id, (t) => t === `Reply ${n}`, `reply ${n}`);
}
watching = longThread.id;
await loadNewest();
check(chat.messages.length === PAGE_SIZE && !chat.start, `the first page holds the newest ${PAGE_SIZE} messages and isn't the start`);
let pages = 1;
while (!chat.start) {
  await loadOlder();
  pages++;
}
check(pages === 3, "scrolling up loads two older pages; the last one is shorter than the limit, so it is the start");
await sameAsPc("after paging");

console.log("\n# A live reply while the newest page loads");
chat = EMPTY_WINDOW;
const posting = send(longThread.id, "Message 71 [now]");
await loadNewest();
await posting;
await replied(longThread.id, (t) => t === "Reply 71", "reply 71");
await Bun.sleep(300);
while (!chat.start) await loadOlder();
await sameAsPc("live reply during the first load");

console.log("\n# Reconnecting");
socket?.close();
await pc("POST", `/api/threads/${longThread.id}/messages`, { text: "Message 72 [now]" });
await replied(longThread.id, (t) => t === "Reply 72", "reply 72");
await connect();
chat = { ...chat, stale: true };
await loadNewest();
check(chat.messages.length === PAGE_SIZE && !chat.start, `after reconnecting, the newest ${PAGE_SIZE} messages replace the old ones, as the app does on hello`);
while (!chat.start) await loadOlder();
await sameAsPc("messages sent from the PC while the app was away, after paging back");

console.log("\n# Photos");
const thread = await direct(helper);
watching = thread.id;
chat = EMPTY_WINDOW;
await loadNewest();
const form = new FormData();
form.append("file", new File([PNG], "photo.png", { type: "image/png" }));
const uploaded = (await (await phone("/api/upload", { method: "POST", body: form })).json()) as { fileId: string; name: string; size: number }[];
check(uploaded.length === 1 && uploaded[0]!.size === PNG.length, "a photo uploads as multipart with the bearer token");
const sent = await send(thread.id, "What is in this picture? [now]", [uploaded[0]!.fileId]);
check(sent.parts.some((p) => p.type === "file" && p.fileId === uploaded[0]!.fileId) && sent.parts.some((p) => p.type === "text"), "the message carries the text and the photo");
await replied(thread.id, () => true, "photo reply");
const picture = await phone(`/files/${uploaded[0]!.fileId}`);
const bytes = Buffer.from(await picture.arrayBuffer());
check(picture.status === 200 && picture.headers.get("content-type")?.startsWith("image/png") === true && bytes.equals(PNG), "the photo loads from /files with the bearer header");
check((await fetch(`${origin}/files/${uploaded[0]!.fileId}`, { headers: { Host: phoneHost } })).status === 401, "without the header /files refuses it (401)");
check((await fetch(`${origin}/files/${uploaded[0]!.fileId}?token=${encodeURIComponent(token)}`, { headers: { Host: phoneHost } })).status === 401, "a token in the address is refused too (401)");

console.log("\n# Sending again");
const draftId = crypto.randomUUID();
const once = await phoneJson<Message>("POST", `/api/threads/${thread.id}/messages`, { id: draftId, text: "Only once [now]" });
const again = await phoneJson<Message>("POST", `/api/threads/${thread.id}/messages`, { id: draftId, text: "Only once [now]" });
check(once.id === draftId && again.id === draftId && (await all(thread.id)).filter((m) => m.author === "user" && textOf(m) === "Only once [now]").length === 1, "sending again with the draft's message id returns the first message and stores it once");
await replied(thread.id, () => true, "reply to the message sent twice");
check((await phonePost(`/api/threads/${longThread.id}/messages`, { id: draftId, text: "Not here" })).status === 409, "the same message id in another chat is refused (409)");
check((await phonePost(`/api/threads/${thread.id}/messages`, { id: "draft-1", text: "Not sent" })).status === 400, "a message id that isn't a UUID is refused (400)");
check((await phonePost(`/api/threads/${thread.id}/messages`, { id: crypto.randomUUID().toUpperCase(), text: "Not sent" })).status === 400, "a message id in capitals is refused (400), so one message has one spelling");

console.log("\n# Files from a bot");
await send(thread.id, "Share the plan [file]");
const withFiles = await replied(thread.id, (t) => t.startsWith("Here's the plan"), "file reply");
const shared = partOf(withFiles, "file").filter((x) => x.m.author === "bot");
check(shared.map((x) => x.part.name).join() === "week-plan.md,chart.png", "the bot's reply carries week-plan.md and chart.png as file parts");
for (const { part } of shared) {
  const res = await phone(`/files/${part.fileId}`);
  const body = Buffer.from(await res.arrayBuffer());
  check(res.status === 200 && body.length === part.size, `${part.name} downloads with the bearer header (${part.size} bytes)`);
}

console.log("\n# Stop");
await send(thread.id, "Write slowly [slow]");
await until("the slow reply to start", async () => textOf(chat.messages.findLast((m) => m.author === "bot")).startsWith("Writing"));
check(events.some((e) => e.type === "status" && e.status.botId === helper.id && e.status.state === "working"), "the bot's status says it is working");
await phoneJson("POST", `/api/threads/${thread.id}/stop`);
const stopped = await until("the stopped reply", async () => {
  const m = last(await all(thread.id));
  return m?.status !== "streaming" && m;
});
check(!textOf(stopped).includes("very end"), `stopping ends the reply early (status "${stopped.status}", text "${textOf(stopped).trim()}")`);

console.log("\n# Questions");
await send(thread.id, "Book a table [ask]");
const asked = partOf(await replied(thread.id, (t) => t.startsWith("I found"), "the question"), "question").pop()!;
check((await phonePost(`/api/messages/${asked.m.id}/answer`, { partIndex: asked.index, option: 1 })).status === 200, "one answer: picking B answers the card");
const afterAnswer = await all(thread.id);
const answeredPart = afterAnswer.find((m) => m.id === asked.m.id)!.parts[asked.index];
check(answeredPart?.type === "question" && answeredPart.answered === 1, "the card shows B as the answer");
check(afterAnswer.some((m) => m.author === "user" && isCardAnswer(m)), "the answer is posted as a card answer, which the app hides like the web app");
const answersTo = (ms: Message[], id: string) => ms.filter((m) => m.author === "user" && m.parts.some((p) => p.type === "answer" && p.messageId === id));
const sameAgain = await phonePost(`/api/messages/${asked.m.id}/answer`, { partIndex: asked.index, option: 1 });
check(sameAgain.status === 200 && answersTo(await all(thread.id), asked.m.id).length === 1, `picking B again is taken as the same answer (${sameAgain.status}) and posts nothing new`);
const twice = await phonePost(`/api/messages/${asked.m.id}/answer`, { partIndex: asked.index, option: 0 });
check(twice.status === 400, `answering differently is refused (${twice.status} "${((await twice.json()) as { error: string }).error}"), which the app shows as already answered`);

await replied(thread.id, () => true, "the answer's reply");
await send(thread.id, "Clean up [multi]");
const multi = partOf(await replied(thread.id, (t) => t.startsWith("Pick every"), "the multi question"), "question").pop()!;
await phoneJson("POST", `/api/messages/${multi.m.id}/answer`, { partIndex: multi.index, options: [0, 2] });
const multiPart = (await all(thread.id)).find((m) => m.id === multi.m.id)!.parts[multi.index];
check(multiPart?.type === "question" && multiPart.answeredOptions?.join() === "0,2", "several answers: A and C are saved together");

await replied(thread.id, () => true, "the multi answer's reply");
await send(thread.id, "Make an invite [other]");
const other = partOf(await replied(thread.id, (t) => t.startsWith("Or tell me"), "the open question"), "question").pop()!;
const typedMark = events.length;
await phoneJson("POST", `/api/messages/${other.m.id}/answer`, { partIndex: other.index, text: "Teal" });
const otherPart = (await all(thread.id)).find((m) => m.id === other.m.id)!.parts[other.index];
check(otherPart?.type === "question" && otherPart.customAnswer === "Teal", "a typed answer is saved as the custom answer");
const typedAgain = await phonePost(`/api/messages/${other.m.id}/answer`, { partIndex: other.index, text: " Teal " });
await replied(thread.id, () => true, "the typed answer's reply");
await Bun.sleep(4000);
const afterTyped = await all(thread.id);
const typedAnswer = answersTo(afterTyped, other.m.id);
const typedEvents = events.slice(typedMark).filter((e) => e.type === "message" && e.message.parts.some((p) => p.type === "answer" && p.messageId === other.m.id));
const typedReplies = afterTyped.filter((m) => m.author === "bot" && typedAnswer[0] && m.seq > typedAnswer[0].seq);
check(typedAgain.status === 200 && typedAnswer.length === 1 && typedEvents.length === 1 && typedReplies.length === 1, `sending the same typed answer again is accepted (${typedAgain.status}) with one answer, one event and one reply (${typedAnswer.length}, ${typedEvents.length}, ${typedReplies.length})`);

console.log("\n# Approvals");
await send(thread.id, "Clean the cache [approve]");
const approval = await until("the approval card", async () => partOf(await all(thread.id), "approval").find((x) => !x.part.decision));
check(approval.part.summary.includes("rm -rf ./build-cache && echo cleaned the build cache in the workspace"), "the card carries the whole command to read before allowing");
check((await phonePost(`/api/approvals/${approval.part.requestId}`, { decision: "allow" })).status === 200, "Allow from the app is accepted");
await replied(thread.id, (t) => t === "Done. I cleaned the build cache.", "the allowed reply");
check(partOf(await all(thread.id), "approval").find((x) => x.part.requestId === approval.part.requestId)?.part.decision === "allow", "the card is marked Allowed");

await send(thread.id, "Clean it again [approve]");
const second = await until("the second approval card", async () => partOf(await all(thread.id), "approval").find((x) => !x.part.decision));
await pc("POST", `/api/approvals/${second.part.requestId}`, { decision: "deny" });
const late = await phonePost(`/api/approvals/${second.part.requestId}`, { decision: "allow" });
check(late.status === 409, `after Deny on the PC, Allow from the app is refused (${late.status}), which the app shows as answered on another device`);
await replied(thread.id, (t) => t === "Okay, I left the build cache alone.", "the denied reply");

console.log("\n# Read state");
const unread = await until("unread", async () => (await pc<Thread[]>("GET", "/api/threads")).find((t) => t.id === thread.id && t.unread > 0));
const mark = events.length;
await phoneJson("POST", `/api/threads/${thread.id}/read`);
const readEvent = await until("the read event", async () => events.slice(mark).find((e) => e.type === "thread" && e.thread.id === thread.id));
check(readEvent.type === "thread" && readEvent.thread.unread === 0, `marking read takes ${unread.unread} unread to 0 and tells every device`);

console.log("\n# A chat between bots that needs you");
const plannerThread = await direct(planner);
await send(plannerThread.id, "Find us a flight [relay]");
const back = await until("the backchannel to need you", async () => (await pc<Thread[]>("GET", "/api/threads")).find((t) => t.kind === "backchannel" && t.needsYou), 45_000);
const rows = buildRows(await phoneJson<Bot[]>("GET", "/api/bots"), await phoneJson<Thread[]>("GET", "/api/threads"), "");
const inboxRow = rows.find((r) => r.kind === "bot" && r.bot.id === inbox.id);
check(inboxRow?.kind === "bot" && inboxRow.pending?.id === back.id, "tapping Inbox Triage opens the chat between bots that needs you");
const backQuestion = partOf(await phoneJson<Message[]>("GET", `/api/threads/${back.id}/messages?limit=${PAGE_SIZE}`), "question").pop()!;
check(backQuestion.part.question === "Which day should I book?", "the app can page that chat and see its question");
await phoneJson("POST", `/api/messages/${backQuestion.m.id}/answer`, { partIndex: backQuestion.index, option: 0 });
check(!(await until("needsYou to clear", async () => (await pc<Thread[]>("GET", "/api/threads")).find((t) => t.id === back.id && !t.needsYou))).needsYou, "answering it from the app clears the flag");

console.log("\n# Cards the iPhone can't show");
await send(thread.id, "Show me [cards]");
const cards = await replied(thread.id, (t) => t.startsWith("Two things"), "the cards reply");
check(partOf(cards, "html").some((x) => x.part.title === "Monthly budget") && partOf(cards, "secret").some((x) => x.part.name === "Weather API key"), "a visual and a secret request arrive as html and secret parts, shown as PC-only cards");

console.log("\n# Usage limit");
await send(thread.id, "Book the flights [limit]");
const resets = await until("the limit card", async () => partOf(await all(thread.id), "limit").pop());
check(resets.m.status === "done" && !resets.part.auto && !resets.part.ended && resets.part.until > Date.now(), "a bot at its usage limit leaves a limit part, not an error; with continuing off the app shows Resets at and Continue");
await pc("PUT", "/api/auto-continue", { enabled: true });
await send(thread.id, "Book them anyway [limit]");
const continues = await until("the waiting limit card", async () => partOf(await all(thread.id), "limit").find((x) => x.m.id !== resets.m.id));
check(continues.part.auto && !continues.part.ended, "with continuing on the app shows Continues at and Cancel");
check(!!partOf(await all(thread.id), "limit").find((x) => x.m.id === resets.m.id && x.part.ended), "the new message ended the first card, so the app drops its button");
check((await phonePost(`/api/messages/${continues.m.id}/limit`, { action: "cancel" })).status === 200, "Cancel from the app is accepted");
check(!!(await until("the card to end", async () => partOf(await all(thread.id), "limit").find((x) => x.m.id === continues.m.id && x.part.ended))), "the wait ends and the card keeps Resets at without a button");
await pc("PUT", "/api/auto-continue", { enabled: false });

console.log("\n# A chat deleted on the PC");
const mark2 = events.length;
await pc("DELETE", `/api/threads/${thread.id}`);
check(!!(await until("thread.deleted", async () => events.slice(mark2).find((e) => e.type === "thread.deleted" && e.threadId === thread.id))), "the app hears thread.deleted and shows that the chat was deleted");
const gone = await phone(`/api/threads/${thread.id}/messages?limit=${PAGE_SIZE}`);
console.log(`     loading it afterwards answers ${gone.status} ${await gone.text()}`);

socket?.close();
console.log(`\n${failures ? `${failures} FAILED` : "all passed"}`);
process.exit(failures ? 1 : 0);
