/**
 * A minimal MCP server (streamable HTTP, JSON responses) that every bot gets for each turn.
 * The URL token identifies the bot, thread and turn, so tools act in the right place.
 */
import { copyFileSync, existsSync, statSync } from "node:fs";
import { basename, isAbsolute, join, resolve } from "node:path";
import { Cron } from "croner";
import { matchApp } from "../shared/connectors";
import { botsNamed, handleOf, linkHandles, mentionedBots, readable } from "../shared/mentions";
import { CONNECTOR_PRESETS } from "../shared/templates";
import { isSomethingElse, type QuestionPart, SOMETHING_ELSE } from "../shared/questions";
import { stripVisualMarkers } from "../shared/visuals";
import type { Bot, Message, MessagePart, Thread } from "../shared/types";
import { FILES_DIR, VERSION } from "./config";
import * as db from "./db";
import { getStatus, publish, setStatus } from "./bus";
import { bringInBot, directThread, kickoff, messageBot, needsSecret, removedNote, turnsByToken, type TurnContext, WAITING_FOR_ANSWER } from "./orchestrator";
import { reschedule } from "./scheduler";
import { envKeyProblem, scrubBotSecrets } from "./secrets";
import { approvalText, clip } from "./providers/spawn";
import * as computer from "./computer";
import * as screen from "./screen";
import { access } from "./oauth";
import { formatVisualPart, storeVisualFile, VisualError } from "./visuals";
import { deliver, WEBHOOK_BODY_MAX } from "./webhook";

type ToolOutput = string | { text: string; image?: Uint8Array; imageType?: "image/png" };

type ToolDef = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  run(args: any, ctx: TurnContext, callId: string): Promise<ToolOutput> | ToolOutput;
};

const str = (description: string) => ({ type: "string", description });
const TARGET = {
  ref: str("Element ref from screen_read, e.g. e12"),
  selector: str("A Playwright locator instead of a ref, e.g. text=Sign in or #email"),
};
const target = (args: any) => ({ ref: args.ref ? String(args.ref) : undefined, selector: args.selector ? String(args.selector) : undefined });
const onPage = (url: string) => `Done. Now on ${url}. Call screen_read to see the result.`;
const PICKER_OPEN = "A file picker is open on this page. Call screen_upload with the file paths (no ref needed) to fill it.";
const onComputer = (image: Uint8Array) => ({ text: "Done. This is your computer's screen now.", image, imageType: "image/png" as const });
const ONE_AT_A_TIME = "Only one of your screen and your computer can be open at a time.";
const switching = new Map<string, Promise<unknown>>();

function oneSurfaceAtATime<T>(botId: string, open: () => Promise<T>): Promise<T> {
  const run = (switching.get(botId) ?? Promise.resolve()).then(open);
  switching.set(botId, run.catch(() => {}));
  return run;
}

async function makeRoomForComputer(botId: string) {
  if (computer.computerSupport() !== "ready" || computer.isComputerOpen(botId) || !screen.isOpen(botId)) return false;
  if (screen.screenState(botId).controller === "user") {
    return reject("user_has_control", `${ONE_AT_A_TIME} The user has control of your screen right now, so it stays open. Wait until they hand it back, or ask in chat.`);
  }
  const closed = await screen.closeForBot(botId);
  if (!closed && screen.isOpen(botId)) {
    return reject("close_failed", `${ONE_AT_A_TIME} Your browser screen didn't close cleanly, so your computer wasn't started.`);
  }
  return closed;
}
const coordinate = (description: string) => ({ type: "number", description });
const POINT = { x: coordinate("Pixels from the left edge of the screenshot"), y: coordinate("Pixels from the top edge of the screenshot") };

export class ToolRejection extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const reject = (code: string, message: string): never => {
  throw new ToolRejection(code, message);
};

function requiredText(args: any, key: string): string {
  const value = args?.[key];
  if (typeof value !== "string" || !value.trim()) return reject(`no_${key}`, `Pass ${key} as non-empty text.`);
  return value;
}

const MAX_QUESTIONS = 5;
const QUESTION = {
  question: str("The question, one sentence"),
  options: { type: "array", items: { type: "string" }, description: "2–6 short options" },
  multi: { type: "boolean", description: "Let the user choose all options that apply" },
  allowOther: { type: "boolean", description: `Add a "${SOMETHING_ELSE}" choice so the user can type their own answer` },
};

function questionPart(args: { options?: unknown; multi?: unknown; allowOther?: unknown }, botId: string): QuestionPart {
  const question = scrubBotSecrets(botId, requiredText(args, "question"));
  const rawOptions: unknown[] = Array.isArray(args.options) ? args.options : [];
  const options = rawOptions
    .filter((o): o is string => typeof o === "string" && !!o.trim())
    .slice(0, 6)
    .map((o: string) => scrubBotSecrets(botId, o));
  if (options.length < 2) return reject("too_few_options", "Give at least two options.");
  if (args.allowOther === true && !options.some(isSomethingElse)) options.push(SOMETHING_ELSE);
  return { type: "question", question, options, ...(args.multi === true && { multi: true }) };
}

function botFile(botId: string, path: string) {
  const full = isAbsolute(path) ? path : resolve(db.getBot(botId)!.cwd, path);
  if (!existsSync(full) || !statSync(full).isFile()) return reject("no_file", `No file at ${full}`);
  return full;
}

type ApprovalOutcome = "approved" | "denied" | "cancelled";
const pendingApprovals = new Map<string, { resolve: (o: ApprovalOutcome) => void; ctx: TurnContext; index: number }>();

function publishThread(threadId: string) {
  const t = db.getThread(threadId);
  if (t) publish({ type: "thread", thread: t });
}

const isLive = (ctx: TurnContext) => turnsByToken.get(ctx.token) === ctx;

export function decideApproval(requestId: string, decision: "allow" | "deny" | "cancel"): boolean {
  const p = pendingApprovals.get(requestId);
  if (!p) return false;
  pendingApprovals.delete(requestId);
  p.resolve(decision === "cancel" || !isLive(p.ctx) ? "cancelled" : decision === "allow" ? "approved" : "denied");
  return true;
}

const threadKind = (threadId: string) => db.getThread(threadId)?.kind ?? null;

function logTurnEvent(ctx: TurnContext, callId: string, e: Pick<db.TrailEvent, "type" | "approvalId" | "toolName" | "outcome"> & { actor?: db.EventActor }) {
  db.logEvent({ actor: "bot", ...e, threadId: ctx.threadId, threadKind: threadKind(ctx.threadId), turnId: ctx.turnId, callId });
}

const PAGE_DEFAULT = 25;
const PAGE_MAX = 50;
const READ_BUDGET = 20_000;
const MESSAGE_CAP = 4_000;
const LABEL_CAP = 200;

function pageLimit(value: unknown): number {
  if (value === undefined || value === null) return PAGE_DEFAULT;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > PAGE_MAX) return reject("bad_limit", `limit must be a whole number from 1 to ${PAGE_MAX}.`);
  return n;
}

function threadCursor(value: unknown) {
  if (value === undefined || value === null || value === "") return null;
  const match = /^(\d+):(.+)$/.exec(String(value));
  if (!match) return reject("bad_cursor", `Bad cursor "${value}". Pass next_cursor from your last list_threads call, or leave it out.`);
  return { updatedAt: Number(match[1]), id: match[2] };
}

function seqCursor(value: unknown): number {
  if (value === undefined || value === null) return 0;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) return reject("bad_after_seq", "after_seq must be a whole number, 0 or more.");
  return n;
}

const botName = (id: string | null) => db.getBot(id ?? "")?.name ?? "A former teammate";
const isoTime = (ms: number) => new Date(ms).toISOString();
const capLabel = (text: string) => (text.length > LABEL_CAP ? `${text.slice(0, LABEL_CAP)}…` : text);

function describeThread(t: Thread): string {
  const label = [t.title && `"${capLabel(t.title)}"`, t.topic && `topic: ${capLabel(t.topic)}`].filter(Boolean).join(", ") || "untitled";
  const members = t.memberIds.map((id) => capLabel(botName(id))).join(", ") || "none";
  return `${t.id} · ${t.kind} · ${label} · members: ${members} · last activity ${isoTime(t.updatedAt)}`;
}

function describeMessage(m: Message, bots: Bot[]): string {
  const author = m.author === "user" ? "User" : m.author === "system" ? "System" : botName(m.botId);
  const full = m.parts
    .map((p) => {
      if (p.type === "text") {
        const text = m.author === "user" ? p.text : stripVisualMarkers(p.text);
        return readable(text, bots);
      }
      if (p.type === "html") return formatVisualPart(p);
      if (p.type === "question") return `[asked: ${p.question}]`;
      if (p.type === "secret") return `[asked for a secret: ${p.name} as ${p.envKey}, ${p.status ?? "pending"}]`;
      return "";
    })
    .filter(Boolean)
    .join("\n")
    .trim();
  const text = full.length > MESSAGE_CAP ? `${full.slice(0, MESSAGE_CAP)}\n[truncated, ${full.length - MESSAGE_CAP} more chars]` : full;
  const files = m.parts.flatMap((p) => (p.type === "file" ? [p.name] : []));
  const attachments = files.length ? `\n[attachments: ${files.join(", ")}]` : "";
  return `#${m.seq} · ${isoTime(m.createdAt)} · ${author}:\n${text || "(no text)"}${attachments}`;
}

const CARD_MAX = 10_000;

export async function askApproval(ctx: TurnContext, callId: string, tool: string, summary: string): Promise<"allow" | "deny"> {
  const requestId = crypto.randomUUID();
  const text = scrubBotSecrets(ctx.botId, summary);
  const hidden = text.length - CARD_MAX;
  const part: MessagePart = { type: "approval", requestId, tool, summary: hidden > 0 ? `${text.slice(0, CARD_MAX)}\n… ${hidden} more characters not shown` : text };
  logTurnEvent(ctx, callId, { type: "approval.request", approvalId: requestId, toolName: tool });
  const index = ctx.addPart(part);
  publishThread(ctx.threadId);
  const prev = getStatus(ctx.botId);
  setStatus(ctx.botId, { state: "blocked", text: "Waiting for your approval", threadId: ctx.threadId });
  const settle = (outcome: ApprovalOutcome) => {
    const actor = outcome === "cancelled" ? "system" : "api";
    logTurnEvent(ctx, callId, { type: "approval.decision", actor, approvalId: requestId, toolName: tool, outcome });
    ctx.updatePart(index, { ...part, decision: outcome === "approved" ? "allow" : "deny" });
    publishThread(ctx.threadId);
    return outcome;
  };
  const outcome = await new Promise<ApprovalOutcome>((res) => {
    pendingApprovals.set(requestId, { resolve: (o) => res(settle(o)), ctx, index });
    if (ctx.signal.aborted) decideApproval(requestId, "cancel");
    else ctx.signal.addEventListener("abort", () => decideApproval(requestId, "cancel"), { once: true });
  });
  if (isLive(ctx)) setStatus(ctx.botId, { state: "working", text: ctx.statusText ?? prev.text, threadId: ctx.threadId });
  return outcome === "approved" ? "allow" : "deny";
}

export function cancelApprovals(ctx: TurnContext) {
  for (const [requestId, p] of pendingApprovals) if (p.ctx === ctx) decideApproval(requestId, "cancel");
}

async function leadOrApproved(ctx: TurnContext, callId: string, tool: string, summary: string): Promise<boolean> {
  if (!db.getBot(ctx.botId)?.isTeamLead) return (await askApproval(ctx, callId, tool, summary)) === "allow";
  logTurnEvent(ctx, callId, { type: "approval.decision", toolName: tool, outcome: "bypassed" });
  return true;
}

const NOT_A_GROUP = "Webhooks are set up per group chat, and this isn't one. In a group chat, call setup_webhook to post a setup card for the user.";
const NO_WEBHOOK =
  "This group has no webhook set up yet. Call setup_webhook to post a setup card for the user, then end your turn. Never ask for the address or secret in chat.";

function groupWebhook(ctx: TurnContext): db.ThreadWebhook {
  if (threadKind(ctx.threadId) !== "group") return reject("not_a_group", NOT_A_GROUP);
  return db.getWebhook(ctx.threadId) ?? reject("no_webhook", NO_WEBHOOK);
}

const READY_AUTH = new Set(["signed-in", "none", "static"]);

function findApp(app: string) {
  const connectors = db.listConnectors();
  const found = matchApp(app, connectors, CONNECTOR_PRESETS);
  if (found && "ambiguous" in found) return reject("ambiguous_app", `"${clip(app, 80)}" matches ${found.ambiguous.join(", ")}. Use the exact plugin name.`);
  if (found) return found;
  const names = [...CONNECTOR_PRESETS.filter((p) => p.preset !== "custom").map((p) => p.preset), ...connectors.map((c) => c.name)];
  return reject("unknown_app", `No app called "${clip(app, 80)}". Pass one of: ${[...new Set(names)].join(", ")}.`);
}

function findTeammate(name: string, ctx: TurnContext): Bot {
  const found = botsNamed(name, db.listBots());
  if (!found.length) return reject("unknown_bot", `No teammate named "${name}". Call list_bots to see who exists.`);
  if (found.length > 1) return reject("ambiguous_bot", `"${name}" matches ${found.map((b) => b.name).join(", ")}. Use their exact name.`);
  if (found[0]!.id === ctx.botId) return reject("self", `"${name}" is you.`);
  return found[0]!;
}

const tools: ToolDef[] = [
  {
    name: "list_bots",
    description: "List your teammates: name, role, provider and what they're doing right now.",
    inputSchema: { type: "object", properties: {} },
    run(_args, ctx) {
      return db
        .listBots()
        .filter((b) => b.id !== ctx.botId)
        .map((b) => {
          const s = getStatus(b.id);
          return `- ${b.name} (${b.provider}): ${b.role || "general helper"} — ${s.state}${s.text ? `: ${s.text}` : ""}`;
        })
        .join("\n") || "No teammates yet.";
    },
  },
  {
    name: "message_bot",
    description:
      "Send a message to a teammate and wait for their reply. Use it to delegate a task or ask for their expertise. Give them full context; they can't see your thread.",
    inputSchema: {
      type: "object",
      properties: { bot: str("Teammate name, e.g. 'Design'"), message: str("What you need from them") },
      required: ["bot", "message"],
    },
    async run(args, ctx) {
      const from = db.getBot(ctx.botId)!;
      const name = requiredText(args, "bot");
      const message = requiredText(args, "message");
      const to = db.findBotByName(name);
      if (!to) return reject("unknown_bot", `No teammate named "${name}". Call list_bots to see who exists.`);
      if (to.id === from.id) return reject("self", "That's you.");
      setStatus(from.id, { state: "waiting", text: `Waiting on ${to.name}`, threadId: ctx.threadId });
      const reply = await messageBot(from, to, message, ctx.depth, ctx.hops, ctx.savedTurnId);
      const removed = !db.getBot(to.id);
      if (isLive(ctx) && !ctx.signal.aborted) {
        setStatus(from.id, { state: "working", text: removed ? `${to.name} was removed` : `Got reply from ${to.name}`, threadId: ctx.threadId });
      }
      return removed ? removedNote(to.name) : `${to.name} replied:\n\n${reply}`;
    },
  },
  {
    name: "ask_user",
    description:
      "Ask the user a short multiple-choice question (2–6 options). They tap an option on their phone; their answer arrives as your next message. With multi, they pick every option that applies and you get all of them. With allowOther, they can type their own answer instead. To ask 2–5 things at once, pass questions instead of question and options: the user goes through them in one card and all the answers arrive together. End your turn after calling this.",
    inputSchema: {
      type: "object",
      properties: {
        ...QUESTION,
        questions: {
          type: "array",
          items: { type: "object", properties: QUESTION, required: ["question", "options"] },
          description: `2–${MAX_QUESTIONS} questions to ask together, each with its own options. Leave out question and options when you use this`,
        },
      },
    },
    run(args, ctx) {
      const asked: Parameters<typeof questionPart>[0][] = Array.isArray(args.questions) && args.questions.length ? args.questions : [args];
      if (asked.length > MAX_QUESTIONS) return reject("too_many_questions", `Ask at most ${MAX_QUESTIONS} questions at once.`);
      const questions = asked.map((q) => questionPart(q, ctx.botId));
      const together = questions.length > 1;
      const setId = crypto.randomUUID();
      for (const q of questions) ctx.addPart(together ? { ...q, setId } : q);
      publishThread(ctx.threadId);
      setStatus(ctx.botId, { state: "blocked", text: WAITING_FOR_ANSWER, threadId: ctx.threadId });
      if (together) return "Questions posted. End your turn now; all the answers will arrive together as a new message.";
      return "Question posted. End your turn now; the user's choice will arrive as a new message.";
    },
  },
  {
    name: "share_file",
    description: "Attach a file you created (or found) to this conversation so the user can open it from any device.",
    inputSchema: {
      type: "object",
      properties: { path: str("Path to the file, absolute or relative to your workspace") },
      required: ["path"],
    },
    run(args, ctx) {
      const full = botFile(ctx.botId, requiredText(args, "path"));
      const size = statSync(full).size;
      if (size > 50 * 1024 * 1024) return reject("file_too_large", "File is over 50 MB; share a smaller file or a link.");
      const f = db.addFile({ thread_id: ctx.threadId, bot_id: ctx.botId, path: "", name: basename(full), size });
      const stored = join(FILES_DIR, f.id);
      copyFileSync(full, stored);
      db.db.query("UPDATE files SET path = ? WHERE id = ?").run(stored, f.id);
      ctx.addPart({ type: "file", fileId: f.id, name: f.name, size });
      return `Shared ${f.name} (${size} bytes).`;
    },
  },
  {
    name: "show_html",
    description:
      "Render an HTML file (up to 1 MB) inline in chat as a sandboxed visual for charts, diagrams, mockups or small interactive tools. Prefer an HTML fragment (no doctype, html, head or body) and use the host theme variables (--background, --foreground, --card, --muted for surfaces, --muted-foreground for secondary text, --border, --primary, --viz-series-1..6) and base classes (.card, .viz-grid, .btn, .table) so it matches light and dark themes automatically. Inline all data: network fetches, external links and chat follow-up calls are blocked; static scripts and styles may only load from cdnjs.cloudflare.com, esm.sh, cdn.jsdelivr.net, unpkg.com, fonts.googleapis.com, fonts.gstatic.com and fonts.bunny.net.",
    inputSchema: {
      type: "object",
      properties: {
        path: str("Path to the HTML file, absolute or relative to your workspace"),
        title: str("Short title for the visual, e.g. 'Monthly budget'"),
        wide: { type: "boolean", description: "Use the wider layout for multi-panel charts, calendars, waterfalls or wide diagrams" },
        page: {
          type: "boolean",
          description: "Set true for a document people come back to, like a report, list or plan. The chat shows a preview card that opens the whole page. To update a page, show it again with the same title",
        },
      },
      required: ["path"],
    },
    run(args, ctx) {
      const part = storeVisualFile(
        ctx.botId,
        ctx.threadId,
        typeof args.path === "string" ? args.path : "",
        typeof args.title === "string" ? args.title : undefined,
        args.wide === true,
        args.page === true,
      );
      ctx.addPart(part);
      return `Shown "${part.title}" ${part.page ? "as a page" : "inline"} in chat.`;
    },
  },
  {
    name: "set_status",
    description: "Show a short live status under your avatar, e.g. 'Reading tomorrow's calendar'. Under 8 words.",
    inputSchema: { type: "object", properties: { text: str("Status line") }, required: ["text"] },
    run(args, ctx) {
      const text = clip(scrubBotSecrets(ctx.botId, requiredText(args, "text")), 60);
      ctx.statusText = text;
      setStatus(ctx.botId, { state: "working", text, threadId: ctx.threadId });
      return "ok";
    },
  },
  {
    name: "set_topic",
    description: "Tag the current thread with a 1–3 word topic, e.g. 'Meal prepping'.",
    inputSchema: { type: "object", properties: { topic: str("Topic") }, required: ["topic"] },
    run(args, ctx) {
      const t = db.updateThread(ctx.threadId, { topic: clip(scrubBotSecrets(ctx.botId, requiredText(args, "topic")), 32) });
      if (t) publish({ type: "thread", thread: t });
      return "ok";
    },
  },
  {
    name: "notify_user",
    description:
      "Post a message to the user in your direct thread with them. Use from routines or bot-to-bot channels when something needs their attention.",
    inputSchema: { type: "object", properties: { message: str("Message") }, required: ["message"] },
    run(args, ctx, callId) {
      const cleaned = scrubBotSecrets(ctx.botId, stripVisualMarkers(requiredText(args, "message")).trim());
      if (!cleaned) return reject("no_message", "Pass message as non-empty text.");
      const t = directThread(ctx.botId, { actor: "bot", turnId: ctx.turnId, callId });
      if (t.id === ctx.threadId) return reject("already_direct", "You're already talking to the user here; just reply.");
      const m = db.addMessage({ threadId: t.id, author: "bot", botId: ctx.botId, fromBotId: ctx.botId, parts: [{ type: "text", text: linkHandles(cleaned, db.listBots()) }] });
      publish({ type: "message", message: m });
      const updated = db.addUnread(m, clip(cleaned, 140));
      if (updated) publish({ type: "thread", thread: updated });
      return "Sent.";
    },
  },
  {
    name: "list_threads",
    description:
      "List Fabs Bot threads (direct chats, groups, bot-to-bot channels), most recent activity first. Read-only. Pass next_cursor back to get the next page.",
    inputSchema: {
      type: "object",
      properties: {
        cursor: str("next_cursor from your last list_threads call; leave out for the first page"),
        limit: { type: "number", description: `Threads per page, 1–${PAGE_MAX} (default ${PAGE_DEFAULT})` },
      },
    },
    run(args) {
      const limit = pageLimit(args.limit);
      const rows = db.pageThreads(threadCursor(args.cursor), limit + 1);
      if (!rows.length) return "No threads.";
      const entries: string[] = [];
      let used = 0;
      let last = rows[0]!;
      for (const t of rows.slice(0, limit)) {
        const entry = `- ${describeThread(t)}`;
        if (entries.length && used + entry.length > READ_BUDGET) break;
        entries.push(entry);
        used += entry.length;
        last = t;
      }
      const next = rows.length > entries.length ? `next_cursor: ${last.updatedAt}:${last.id}` : "No more threads.";
      return [...entries, next].join("\n");
    },
  },
  {
    name: "read_thread",
    description:
      "Read a page of messages from any thread, oldest first, without posting to it or joining it. Pass next_after_seq back as after_seq to continue. Very long messages are truncated.",
    inputSchema: {
      type: "object",
      properties: {
        thread_id: str("Thread id from list_threads"),
        after_seq: { type: "number", description: "Only messages after this seq; leave out to start at the beginning" },
        limit: { type: "number", description: `Messages per page, 1–${PAGE_MAX} (default ${PAGE_DEFAULT})` },
      },
      required: ["thread_id"],
    },
    run(args) {
      const thread = db.getThread(String(args.thread_id ?? ""));
      if (!thread) return reject("unknown_thread", `No thread with id "${args.thread_id}". Call list_threads to find one.`);
      const afterSeq = seqCursor(args.after_seq);
      const limit = pageLimit(args.limit);
      const bots = db.listBots();
      const rows = db.pageMessages(thread.id, afterSeq, limit + 1);
      const entries: string[] = [];
      let used = 0;
      let lastSeq = afterSeq;
      for (const m of rows.slice(0, limit)) {
        const entry = describeMessage(m, bots);
        if (entries.length && used + entry.length > READ_BUDGET) break;
        entries.push(entry);
        used += entry.length;
        lastSeq = m.seq;
      }
      const next = rows.length > entries.length ? `next_after_seq: ${lastSeq}` : "End of thread.";
      const body = entries.length ? entries.join("\n\n") : `No messages after seq ${afterSeq}.`;
      return `Thread ${describeThread(thread)}\n\n${body}\n\n${next}`;
    },
  },
  {
    name: "schedule_routine",
    description:
      "Create a recurring routine for yourself. At each run you get `prompt` as a new message in your 1:1 chat with the user. Cron uses the PC's local time, e.g. '41 8 * * 0' = Sundays 8:41.",
    inputSchema: {
      type: "object",
      properties: { name: str("Short name"), cron: str("5-field cron expression"), prompt: str("What to do each run") },
      required: ["name", "cron", "prompt"],
    },
    run(args, ctx) {
      const name = requiredText(args, "name");
      const cron = requiredText(args, "cron");
      const prompt = requiredText(args, "prompt");
      let next: Date | null;
      try {
        next = new Cron(cron, { paused: true }).nextRun();
      } catch (e) {
        return reject("bad_cron", `Invalid cron: ${(e as Error).message}`);
      }
      const r = db.saveRoutine({
        id: db.newId(),
        botId: ctx.botId,
        name,
        cron,
        prompt,
        threadId: null,
        enabled: true,
      });
      reschedule();
      return `Routine "${r.name}" scheduled (id ${r.id}). Next run: ${next?.toString() ?? "never"}.`;
    },
  },
  {
    name: "list_routines",
    description: "List your routines.",
    inputSchema: { type: "object", properties: {} },
    run(_args, ctx) {
      const rs = db.listRoutines(ctx.botId);
      return rs.length ? rs.map((r) => `- ${r.id} "${r.name}" ${r.cron} ${r.enabled ? "" : "(paused)"}: ${r.prompt}`).join("\n") : "No routines.";
    },
  },
  {
    name: "delete_routine",
    description: "Delete one of your routines by id.",
    inputSchema: { type: "object", properties: { id: str("Routine id") }, required: ["id"] },
    run(args, ctx) {
      const r = db.getRoutine(requiredText(args, "id"));
      if (!r || r.botId !== ctx.botId) return reject("unknown_routine", "No such routine.");
      db.deleteRoutine(r.id);
      reschedule();
      return "Deleted.";
    },
  },
  {
    name: "start_group",
    description:
      "Start a new group chat with the user, you and the named teammates, opened by your kickoff message. The user must approve it first unless you are the team lead. Then the user is taken to the group, and the teammates you @mention start there. The current chat stays as it is.",
    inputSchema: {
      type: "object",
      properties: {
        bots: { type: "array", items: { type: "string" }, description: "Teammate names, e.g. ['Design', 'Engineer']" },
        title: str("Group title, e.g. 'Launch plan'"),
        kickoff: str("The group's first message: the context and who owns what, with each teammate's @handle, e.g. '@Design owns the mockups'"),
      },
      required: ["bots", "title", "kickoff"],
    },
    async run(args, ctx, callId) {
      const names = (Array.isArray(args.bots) ? args.bots : []).map(String);
      if (!names.length) return reject("no_teammates", "Name at least one teammate.");
      const title = clip(String(args.title ?? "").trim(), 80);
      if (!title) return reject("no_title", "Give the group a title.");
      const picked: Bot[] = [];
      for (const name of names) {
        const bot = findTeammate(name, ctx);
        if (!picked.some((b) => b.id === bot.id)) picked.push(bot);
      }
      const brief = stripVisualMarkers(String(args.kickoff ?? "").trim());
      if (!brief) return reject("no_kickoff", "Write a kickoff: the context and who owns what, with each teammate's @handle.");
      const linked = linkHandles(brief, db.listBots());
      const named = mentionedBots(linked, picked);
      if (!named.length) return reject("kickoff_names_no_teammate", `Your kickoff names no teammate. Hand each one their part with their @handle: ${picked.map((b) => `@${handleOf(b.name)}`).join(", ")}.`);
      const who = picked.map((b) => b.name).join(", ");
      if (!(await leadOrApproved(ctx, callId, "start_group", `Start "${title}" with ${who}`))) {
        return `The user declined starting "${title}". Nothing changed.`;
      }
      if (!db.getBot(ctx.botId) || picked.some((b) => !db.getBot(b.id))) return reject("bot_deleted", "A teammate was deleted meanwhile. Nothing changed.");
      const thread = db.createThread("group", [ctx.botId, ...picked.map((b) => b.id)], title, { actor: "bot", turnId: ctx.turnId, callId });
      publish({ type: "thread", thread });
      const started = kickoff(thread.id, ctx.botId, linked, ctx.hops).map(botName);
      publish({ type: "thread.open", threadId: thread.id, fromThreadId: ctx.threadId });
      const next = started.length ? `${started.join(", ")} started on it there.` : "No teammate started; the group waits for the user.";
      return `Started group "${title}" (id ${thread.id}) with the user, you and ${who}, posted your kickoff there and took the user to it. ${next} Continue the work in the group, not in this chat or through message_bot; teammates hand back to you there with your @handle. End this turn with one short line pointing to the group.`;
    },
  },
  {
    name: "invite_bot",
    description: "Add a teammate to this group chat. The user must approve it first unless you are the team lead. Only works in group chats; elsewhere use start_group.",
    inputSchema: { type: "object", properties: { name: str("Teammate name, e.g. 'Engineer'") }, required: ["name"] },
    async run(args, ctx, callId) {
      const thread = db.getThread(ctx.threadId);
      if (thread?.kind !== "group") return reject("not_a_group", "This isn't a group chat. Use start_group to open a new group with the user and your teammates.");
      const bot = findTeammate(requiredText(args, "name"), ctx);
      if (thread.memberIds.includes(bot.id)) return reject("already_member", `${bot.name} is already in this chat.`);
      if (!(await leadOrApproved(ctx, callId, "invite_bot", `Add ${bot.name} to this chat`))) {
        return `The user declined adding ${bot.name}. Nothing changed.`;
      }
      if (db.getThread(ctx.threadId)?.memberIds.includes(bot.id)) return reject("already_member", `${bot.name} is already in this chat.`);
      if (!bringInBot(ctx.threadId, bot.id)) return reject("gone", "This chat or teammate no longer exists. Nothing changed.");
      return `${bot.name} joined this chat. Write @${handleOf(bot.name)} to hand them the floor.`;
    },
  },
  {
    name: "send_webhook",
    description:
      "Send a task to this group chat's webhook, which the user set up. Fabs Bot posts the task and a request id to it; you never see the address or secret. Success only means the endpoint received it, not that the work is done, and no reply comes back. Only works in a group chat with a webhook set up.",
    inputSchema: {
      type: "object",
      properties: {
        task: str("The task for the receiver, in plain words with the context it needs"),
        request_id: str("Only to retry a send that failed: its request id from this group, so the receiver can drop duplicates"),
      },
      required: ["task"],
    },
    async run(args, ctx, callId) {
      groupWebhook(ctx);
      const task = stripVisualMarkers(String(args.task ?? "").trim());
      if (!task) return reject("no_task", "Pass task: what the receiver should do.");
      const retry = args.request_id ? String(args.request_id) : null;
      if (retry && !db.webhookSent(ctx.threadId, retry)) {
        return reject("unknown_request_id", `"${clip(retry, 80)}" isn't a request id this group sent. Leave request_id out for a new send, or pass the id of an earlier send in this group.`);
      }
      const requestId = retry ?? `fabs-${crypto.randomUUID()}`;
      const body = JSON.stringify({ requestId, task });
      if (Buffer.byteLength(body) > WEBHOOK_BODY_MAX) return reject("task_too_long", "The task is over 1 MiB. Shorten it, or share the details as a file and summarize them.");
      if (db.getBot(ctx.botId)?.autonomy === "ask" && (await askApproval(ctx, callId, "send_webhook", `Send to this group's webhook: ${clip(task, 300)}`)) !== "allow") {
        return "The user declined sending it. Nothing was sent.";
      }
      const hook = groupWebhook(ctx);
      const sending: MessagePart = { type: "webhook", requestId, state: "sending", detail: "" };
      const index = ctx.addPart(sending);
      const result = await deliver(hook, body, ctx.signal);
      ctx.updatePart(index, { ...sending, state: result.ok ? "received" : "failed", detail: result.detail });
      if (!result.ok) {
        return reject("not_delivered", `Not delivered: ${result.detail}. Tell the group it failed. To retry, call send_webhook again with request_id ${requestId} so the receiver can drop duplicates.`);
      }
      return `Received by the endpoint (${result.detail}, request ${requestId}). That only means it arrived. You won't learn whether the work starts or finishes, and no reply comes back here. Tell the group in one line that it was received; don't say it's running or done.`;
    },
  },
  {
    name: "setup_webhook",
    description:
      "Post a card in this group chat that the user taps to set up or change its webhook. They enter the address and any secret there, so never ask for them in chat. Only works in a group chat.",
    inputSchema: { type: "object", properties: {} },
    run(_args, ctx) {
      if (threadKind(ctx.threadId) !== "group") return reject("not_a_group", "Webhooks are set up per group chat, and this isn't one. Ask the user to open a group chat for it first.");
      ctx.addPart({ type: "webhook-setup" });
      return "Posted the setup card. The user enters the address and any signing secret there; you never see them. End your turn with one short line pointing to the card.";
    },
  },
  {
    name: "request_connector",
    description:
      "Ask the user to connect an app for you, like gmail, gcal (Google Calendar), notion, linear, vercel, sentry or github, or any plugin added in Fabs Bot by name. Posts a Connect card in chat where they sign in, so never ask for passwords or tokens in chat. End your turn after calling this; you get a message once it's connected and its tools are yours.",
    inputSchema: { type: "object", properties: { app: str("App or plugin name, e.g. gmail, gcal, Google Calendar or Notion") }, required: ["app"] },
    run(args, ctx) {
      const { connector, preset } = findApp(requiredText(args, "app"));
      const name = connector?.name ?? preset!.name;
      const attached = !!connector && !!db.getBot(ctx.botId)?.connectorIds.includes(connector.id);
      if (attached && READY_AUTH.has(access(connector).auth)) return `${name} is already connected for you. Use its tools.`;
      ctx.addPart({ type: "connector", botId: ctx.botId, preset: connector?.preset ?? preset!.preset, name, ...(connector && { connectorId: connector.id }) });
      publishThread(ctx.threadId);
      setStatus(ctx.botId, { state: "blocked", text: `Waiting for you to connect ${name}`, threadId: ctx.threadId });
      return `Posted a Connect card for ${name}. End your turn now with one short line pointing to it; you'll get a message once the user connects it.`;
    },
  },
  {
    name: "request_secret",
    description:
      "Post a secure card asking the user for an API key, token or password. They paste it into the card and it is stored on this PC (never in chat) and set in your environment as env_key from your next turn on. Never ask for secrets in chat and never print them. After posting, end your turn.",
    inputSchema: {
      type: "object",
      properties: {
        name: str("What it is, e.g. 'Blotato API key'"),
        env_key: str("Environment variable that will hold it, e.g. BLOTATO_API_KEY"),
        description: str("Where the user finds it, e.g. 'Find it in Blotato under Settings, then API.'"),
      },
      required: ["name", "env_key"],
    },
    run(args, ctx) {
      const name = clip(scrubBotSecrets(ctx.botId, stripVisualMarkers(requiredText(args, "name")).trim()), 80);
      const envKey = requiredText(args, "env_key").trim();
      const problem = envKeyProblem(envKey);
      if (problem) return reject("bad_env_key", problem);
      const description = clip(scrubBotSecrets(ctx.botId, stripVisualMarkers(String(args.description ?? "")).trim()), 300);
      ctx.addPart({ type: "secret", requestId: crypto.randomUUID(), botId: ctx.botId, name, envKey, description, status: "pending" });
      publishThread(ctx.threadId);
      setStatus(ctx.botId, { state: "blocked", text: needsSecret(name), threadId: ctx.threadId });
      return `Posted the secure card for ${envKey}. End your turn now with one short line pointing to the card. You'll get a message once the user saves it, and $${envKey} is set in your environment from then on.`;
    },
  },
  {
    name: "screen_open",
    description:
      "Open a web page on your screen: your own Chromium browser on the user's PC, which the user can watch as your screen. It keeps your logins between chats. Use it when a task needs a real browser (signing in, clicking, filling forms, checking a site you built); WebFetch is fine for just reading a page.",
    inputSchema: { type: "object", properties: { url: str("Address to open, e.g. localhost:5173 or https://example.com") }, required: ["url"] },
    async run(args, ctx) {
      const page = await oneSurfaceAtATime(ctx.botId, () => {
        if (computer.isComputerOpen(ctx.botId)) {
          return reject("computer_open", `${ONE_AT_A_TIME} Your computer is open: finish there, save your work and call computer_close, then screen_open again. Or use a browser inside your computer.`);
        }
        return screen.openPage(ctx.botId, String(args.url ?? ""));
      });
      return `Opened ${page.url}${page.title ? ` ("${page.title}")` : ""}${page.status >= 400 ? `, HTTP ${page.status}` : ""}. Call screen_read to see the page and get element refs.`;
    },
  },
  {
    name: "screen_read",
    description:
      "Read the page on your screen: its address, title and an accessibility tree where each element has a ref like e12 that screen_click and screen_type accept. Refs change whenever the page changes, so read again after acting. Set screenshot to also get a picture.",
    inputSchema: { type: "object", properties: { screenshot: { type: "boolean", description: "Also return a screenshot" } } },
    async run(args, ctx) {
      const page = await screen.readPage(ctx.botId, args.screenshot === true);
      return { text: `${page.url}${page.title ? ` · ${page.title}` : ""}\n\n${page.tree}${page.picker ? `\n\n${PICKER_OPEN}` : ""}`, image: page.image };
    },
  },
  {
    name: "screen_click",
    description: "Click an element on your screen by ref (from screen_read) or selector.",
    inputSchema: { type: "object", properties: { ...TARGET, double: { type: "boolean", description: "Double-click" } } },
    async run(args, ctx) {
      return onPage(await screen.click(ctx.botId, target(args), args.double === true));
    },
  },
  {
    name: "screen_type",
    description:
      "Type text on your screen. With a ref or selector it replaces that field's text; without one it types where the cursor is. Set submit to press Enter afterwards.",
    inputSchema: {
      type: "object",
      properties: { text: str("Text to type"), ...TARGET, submit: { type: "boolean", description: "Press Enter after typing" } },
      required: ["text"],
    },
    async run(args, ctx) {
      return onPage(await screen.typeText(ctx.botId, String(args.text ?? ""), target(args), args.submit === true));
    },
  },
  {
    name: "screen_press",
    description: "Press a key on your screen, e.g. Enter, Escape, Tab, ArrowDown or Control+A.",
    inputSchema: { type: "object", properties: { key: str("Key or chord") }, required: ["key"] },
    async run(args, ctx) {
      return onPage(await screen.pressKey(ctx.botId, String(args.key ?? "")));
    },
  },
  {
    name: "screen_scroll",
    description: "Scroll the page on your screen.",
    inputSchema: {
      type: "object",
      properties: { direction: { type: "string", enum: ["up", "down"] }, amount: { type: "number", description: "Pixels, default 600" } },
      required: ["direction"],
    },
    async run(args, ctx) {
      const amount = Math.min(Math.max(Number(args.amount) || 600, 50), 5_000);
      return onPage(await screen.scroll(ctx.botId, args.direction === "up" ? "up" : "down", amount));
    },
  },
  {
    name: "screen_wait",
    description: "Wait until text appears on your screen, or the address contains a string. Use after an action that loads slowly.",
    inputSchema: {
      type: "object",
      properties: { text: str("Text to wait for"), url: str("Part of the address to wait for"), timeout_ms: { type: "number", description: "Default 10000, at most 60000" } },
    },
    async run(args, ctx) {
      const timeoutMs = Math.min(Math.max(Number(args.timeout_ms) || 10_000, 500), 60_000);
      const text = args.text ? String(args.text) : undefined;
      const url = args.url ? String(args.url) : undefined;
      return onPage(await screen.waitFor(ctx.botId, { text, url, timeoutMs }));
    },
  },
  {
    name: "screen_upload",
    description:
      "Upload files from this PC into a page on your screen, e.g. a resume PDF on a job form. Pass the ref of the upload button or file field, or no ref when screen_read says a file picker is open. File pickers never show on your screen, so don't try keyboard shortcuts for them.",
    inputSchema: {
      type: "object",
      properties: { paths: { type: "array", items: { type: "string" }, description: "Files to upload, absolute or relative to your workspace" }, ...TARGET },
      required: ["paths"],
    },
    async run(args, ctx) {
      const paths: string[] = (Array.isArray(args.paths) ? args.paths : [args.paths]).filter(Boolean).map(String);
      if (!paths.length) return reject("no_paths", "Pass paths: the files to upload.");
      const files = paths.map((p) => botFile(ctx.botId, p));
      await screen.upload(ctx.botId, files, target(args));
      return `Uploaded ${files.map((f) => basename(f)).join(", ")}. Call screen_read to check the page took it.`;
    },
  },
  {
    name: "screen_close",
    description: "Close your screen when you're finished with it. Your logins stay for next time.",
    inputSchema: { type: "object", properties: {} },
    async run(_args, ctx) {
      if (await screen.closeForBot(ctx.botId)) return "Closed.";
      if (screen.isOpen(ctx.botId)) return reject("close_failed", "Your screen didn't close cleanly and is still running.");
      return "Your screen was already closed.";
    },
  },
  {
    name: "screen_hand_over",
    description:
      "Ask the user to take over your screen for a step only they can do: signing in, a CAPTCHA, a payment, a passkey. Posts a card with your reason; then end your turn. When they hand the screen back you get a message and can carry on.",
    inputSchema: { type: "object", properties: { reason: str("What they should do, e.g. 'Sign in to the dashboard, then hand the screen back.'") }, required: ["reason"] },
    run(args, ctx) {
      if (!screen.isOpen(ctx.botId)) return reject("not_open", "Your screen has nothing open. Open the page first with screen_open.");
      const reason = clip(scrubBotSecrets(ctx.botId, String(args.reason ?? "").trim()), 300);
      if (!reason) return reject("no_reason", "Pass reason: what the user should do on your screen, e.g. 'Sign in to the dashboard, then hand the screen back.'");
      ctx.addPart({ type: "screen", botId: ctx.botId, reason });
      publishThread(ctx.threadId);
      setStatus(ctx.botId, { state: "blocked", text: "Needs you on its screen", threadId: ctx.threadId });
      return "Posted. End your turn now; you'll get a message when the user hands your screen back.";
    },
  },
  {
    name: "computer_open",
    description:
      `Start a program on your computer: your own Linux desktop on the user's PC (1280x800, no taskbar), which the user can watch as your computer. Use it for desktop apps and native dialogs outside a web page; use screen_open for web pages. Pass a shell command, e.g. ${computer.programExamples().join(" or ")}. Starts the computer if it's off, closing your browser screen first (only one can be open at a time), and returns a screenshot.`,
    inputSchema: { type: "object", properties: { command: str("Shell command that starts the program, run in your workspace folder") }, required: ["command"] },
    async run(args, ctx, callId) {
      const command = requiredText(args, "command");
      if (db.getBot(ctx.botId)?.autonomy === "ask" && (await askApproval(ctx, callId, "computer_open", `Run on its computer: ${command}`)) !== "allow") {
        return "The user declined running it. Nothing was started.";
      }
      const { closedScreen, started } = await oneSurfaceAtATime(ctx.botId, async () => {
        const closedScreen = await makeRoomForComputer(ctx.botId);
        return { closedScreen, started: await computer.openProgram(ctx.botId, command, db.getBot(ctx.botId)?.cwd ?? "") };
      });
      const exited = started.exitCode === null ? "" : ` It exited with code ${started.exitCode}.${started.output ? `\n${started.output}` : ""}`;
      const closed = closedScreen ? ` ${ONE_AT_A_TIME} Your browser screen was closed to open your computer: its logins are kept, its open pages aren't. If you need a browser now, start one inside your computer.` : "";
      return { text: `Started ${clip(command, 80)}.${exited}${closed} This is your computer's screen now.`, image: started.image, imageType: "image/png" };
    },
  },
  {
    name: "computer_screenshot",
    description: "See your computer's screen. Positions in it are pixels from the top-left corner of the 1280x800 screen.",
    inputSchema: { type: "object", properties: {} },
    async run(_args, ctx) {
      return { text: "Your computer's screen.", image: await computer.screenshot(ctx.botId), imageType: "image/png" };
    },
  },
  {
    name: "computer_click",
    description: "Click at a point on your computer's screen. Returns a screenshot afterwards.",
    inputSchema: {
      type: "object",
      properties: { ...POINT, button: { type: "string", enum: ["left", "right", "middle"] }, double: { type: "boolean", description: "Double-click" } },
      required: ["x", "y"],
    },
    async run(args, ctx) {
      const button = args.button === "right" || args.button === "middle" ? args.button : "left";
      return onComputer(await computer.click(ctx.botId, Number(args.x), Number(args.y), button, args.double === true));
    },
  },
  {
    name: "computer_type",
    description: "Type text on your computer where the keyboard focus is. Only characters on a US keyboard; use computer_key for shortcuts. Returns a screenshot afterwards.",
    inputSchema: { type: "object", properties: { text: str("Text to type") }, required: ["text"] },
    async run(args, ctx) {
      return onComputer(await computer.typeText(ctx.botId, String(args.text ?? "")));
    },
  },
  {
    name: "computer_key",
    description: "Press a key or shortcut on your computer, e.g. Enter, Escape, Tab, ctrl+s, alt+tab or alt+F4. Returns a screenshot afterwards.",
    inputSchema: { type: "object", properties: { key: str("Key or shortcut, with + between keys") }, required: ["key"] },
    async run(args, ctx) {
      return onComputer(await computer.pressKeys(ctx.botId, String(args.key ?? "")));
    },
  },
  {
    name: "computer_scroll",
    description: "Scroll at a point on your computer's screen. Returns a screenshot afterwards.",
    inputSchema: {
      type: "object",
      properties: { ...POINT, direction: { type: "string", enum: ["up", "down", "left", "right"] }, amount: { type: "number", description: "Wheel notches, default 5" } },
      required: ["x", "y", "direction"],
    },
    async run(args, ctx) {
      const direction = ["up", "down", "left", "right"].includes(args.direction) ? args.direction : "down";
      const notches = Math.min(Math.max(Math.round(Number(args.amount) || 5), 1), 50);
      return onComputer(await computer.scroll(ctx.botId, Number(args.x), Number(args.y), direction, notches));
    },
  },
  {
    name: "computer_close",
    description: "Shut down your computer and close its programs when you're finished. Save your work first.",
    inputSchema: { type: "object", properties: {} },
    async run(_args, ctx) {
      return (await computer.closeForBot(ctx.botId)) ? "Shut down." : "Your computer was already off.";
    },
  },
  {
    name: "computer_hand_over",
    description:
      "Ask the user to take over your computer for a step only they can do, like typing a password or confirming something. Posts a card with your reason; then end your turn. When they hand the computer back you get a message and can carry on.",
    inputSchema: { type: "object", properties: { reason: str("What they should do, e.g. 'Unlock the wallet, then hand the computer back.'") }, required: ["reason"] },
    run(args, ctx) {
      if (!computer.isComputerOn(ctx.botId)) return reject("off", "Your computer is off. Start the program first with computer_open.");
      const reason = clip(scrubBotSecrets(ctx.botId, String(args.reason ?? "").trim()), 300);
      if (!reason) return reject("no_reason", "Pass reason: what the user should do on your computer, e.g. 'Unlock the wallet, then hand the computer back.'");
      ctx.addPart({ type: "screen", botId: ctx.botId, reason, surface: "computer" });
      publishThread(ctx.threadId);
      setStatus(ctx.botId, { state: "blocked", text: "Needs you on its computer", threadId: ctx.threadId });
      return "Posted. End your turn now; you'll get a message when the user hands your computer back.";
    },
  },
  {
    name: "approve",
    description: "Internal: permission prompt relay. Do not call directly.",
    inputSchema: {
      type: "object",
      properties: { tool_name: { type: "string" }, input: { type: "object" }, tool_use_id: { type: "string" } },
    },
    async run(args, ctx, callId) {
      const input = args.input ?? {};
      const decision = await askApproval(ctx, callId, String(args.tool_name), approvalText(input));
      return JSON.stringify(
        decision === "allow" ? { behavior: "allow", updatedInput: input } : { behavior: "deny", message: "The user declined this action." },
      );
    },
  },
];

const CORE_TOOLS = ["set_status", "ask_user", "share_file", "message_bot"];
const META_TOOLS = ["tool_search", "tool_call", "approve"];
const CATEGORIES: { name: string; aliases: string[]; tools: string[] }[] = [
  {
    name: "Team & threads",
    aliases: ["team", "teammate", "bot", "group", "thread", "chat", "topic", "notify", "invite", "summarize"],
    tools: ["list_bots", "set_topic", "notify_user", "list_threads", "read_thread", "start_group", "invite_bot"],
  },
  { name: "Routines", aliases: ["routine", "cron", "schedule", "recurring", "daily", "weekly", "reminder"], tools: ["schedule_routine", "list_routines", "delete_routine"] },
  {
    name: "Apps & secrets",
    aliases: ["app", "plugin", "connector", "connect", "oauth", "gmail", "calendar", "gcal", "notion", "github", "secret", "key", "token", "password", "credential"],
    tools: ["request_connector", "request_secret"],
  },
  { name: "Visuals", aliases: ["visual", "chart", "html", "diagram", "graph", "mockup", "page", "report", "document"], tools: ["show_html"] },
  { name: "Webhooks for groups", aliases: ["webhook"], tools: ["send_webhook", "setup_webhook"] },
  {
    name: "Screen",
    aliases: ["browser", "web", "screen", "page", "site", "website", "chromium", "login"],
    tools: ["screen_open", "screen_read", "screen_click", "screen_type", "screen_press", "screen_scroll", "screen_wait", "screen_upload", "screen_close", "screen_hand_over"],
  },
  {
    name: "Computer",
    aliases: ["desktop", "computer", "native", "dialog", "window", "linux"],
    tools: ["computer_open", "computer_screenshot", "computer_click", "computer_type", "computer_key", "computer_scroll", "computer_close", "computer_hand_over"],
  },
];
const SEARCH_LIMIT = 12;
const STOP_WORDS = new Set(["the", "and", "for", "with", "you", "your", "that", "this", "from", "into", "how", "use", "tool", "tools", "can", "want", "need"]);

const isAvailable = (t: ToolDef) => computer.computerSupport() === "ready" || !t.name.startsWith("computer_");
const deferredTools = () => tools.filter((t) => !CORE_TOOLS.includes(t.name) && !META_TOOLS.includes(t.name) && isAvailable(t));
const categoryOf = (name: string) => CATEGORIES.find((c) => c.tools.includes(name));
const oneLine = (description: string) => clip(description.split(/(?<=\.)\s/)[0] ?? description, 110);

function searchScore(t: ToolDef, terms: string[]): number {
  const aliases = categoryOf(t.name)?.aliases ?? [];
  const description = t.description.toLowerCase();
  let score = 0;
  for (const term of terms) {
    if (t.name === term) score += 10;
    else if (t.name.includes(term)) score += 4;
    if (aliases.some((a) => a === term || term === `${a}s` || (term.length > 3 && a.startsWith(term)))) score += 3;
    if (description.includes(term)) score += 1;
  }
  return score;
}

function toolCatalog(available: ToolDef[]): string {
  const groups = CATEGORIES.map((c) => ({ name: c.name, tools: available.filter((t) => c.tools.includes(t.name)) })).filter((g) => g.tools.length);
  const body = groups.map((g) => `${g.name}:\n${g.tools.map((t) => `- ${t.name}: ${oneLine(t.description)}`).join("\n")}`).join("\n\n");
  return `Deferred tools. Get a tool's parameters with tool_search({ query: "<tool name or keyword>" }), then call it with tool_call({ name, arguments }).\n\n${body}`;
}

function searchTools(query: unknown): string {
  const available = deferredTools();
  const text = typeof query === "string" ? query.trim().toLowerCase().replace(/^select:/, "") : "";
  if (!text || text === "*") return toolCatalog(available);
  const terms = text.split(/[^a-z0-9_]+/).filter((w) => w.length > 2 && !STOP_WORDS.has(w));
  const ranked = available
    .map((t) => ({ t, score: searchScore(t, terms) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score);
  if (!ranked.length) {
    const categories = CATEGORIES.filter((c) => c.tools.some((name) => available.some((t) => t.name === name))).map((c) => c.name);
    return `No tools match "${clip(text, 80)}". Categories: ${categories.join(", ")}. Call tool_search with "*" to list every tool.`;
  }
  const shown = ranked.slice(0, SEARCH_LIMIT).map(({ t }) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema }));
  const more = ranked.length > shown.length ? ` ${ranked.length - shown.length} more matched; narrow the query to see them.` : "";
  return `Call one with tool_call({ name, arguments }).${more}\n${JSON.stringify(shown)}`;
}

function resolveToolCall(args: any, botId?: string): { tool: ToolDef; args: Record<string, unknown> } {
  const name = typeof args?.name === "string" ? args.name.trim() : "";
  if (!name) return reject("no_name", "Pass name: the tool to call, e.g. schedule_routine. Find it with tool_search.");
  if (META_TOOLS.includes(name)) return reject("not_callable", `${name} can't be called through tool_call.`);
  const tool = tools.find((t) => t.name === name && isAvailable(t));
  if (!tool) {
    const safeName = clip(botId ? scrubBotSecrets(botId, name) : name, 80);
    return reject("unknown_tool", `No tool called "${safeName}". Call tool_search to find the right one.`);
  }
  const inner = args.arguments === undefined ? {} : args.arguments;
  if (inner === null || typeof inner !== "object" || Array.isArray(inner)) {
    return reject("bad_arguments", "Pass arguments as an object matching the tool's inputSchema.");
  }
  return { tool, args: inner };
}

tools.push({
  name: "tool_search",
  description: "Load the parameter schemas of Fabs Bot tools that aren't loaded yet, by tool name or keyword. Then run one with tool_call.",
  inputSchema: { type: "object", properties: { query: str('Tool name or keywords, e.g. "routine"; "*" lists every tool') } },
  run(args) {
    return searchTools(args?.query);
  },
});

const TOOL_CALL_SCHEMA = {
  name: "tool_call",
  description: "Run a Fabs Bot tool found with tool_search.",
  inputSchema: {
    type: "object",
    properties: { name: str("Tool name, e.g. schedule_routine"), arguments: { type: "object", description: "Arguments matching its inputSchema" } },
    required: ["name"],
  },
};

export function offeredToolSchemas(opts: { includeApprove?: boolean } = {}) {
  const pick = (name: string) => {
    const { description, inputSchema } = tools.find((t) => t.name === name)!;
    return { name, description, inputSchema };
  };
  return [...CORE_TOOLS.map(pick), pick("tool_search"), TOOL_CALL_SCHEMA, ...(opts.includeApprove ? [pick("approve")] : [])];
}

export const includesApprove = (bot: Bot | null) => bot?.provider === "claude" && bot.autonomy === "ask";

type RpcRequest = { jsonrpc: "2.0"; id?: number | string; method: string; params?: any };

const PROGRESS_EVERY_MS = 30_000;

function withProgress(progressToken: string | number, work: Promise<unknown>) {
  const encoder = new TextEncoder();
  let progress = 0;
  return new ReadableStream<Uint8Array>({
    async pull(stream) {
      const response = await Promise.race([work, Bun.sleep(PROGRESS_EVERY_MS)]);
      const message = response ?? { jsonrpc: "2.0", method: "notifications/progress", params: { progressToken, progress: ++progress } };
      stream.enqueue(encoder.encode(`data: ${JSON.stringify(message)}\n\n`));
      if (response) stream.close();
    },
  });
}

export async function handleMcp(req: Request, token: string): Promise<Response> {
  if (req.method === "GET") return new Response("SSE not supported", { status: 405 });
  if (req.method === "DELETE") return new Response(null, { status: 204 });
  const ctx = turnsByToken.get(token);
  if (!ctx || ctx.signal.aborted) return new Response("turn is over", { status: 404 });

  const body = (await req.json()) as RpcRequest | RpcRequest[];
  const progressToken = Array.isArray(body) ? undefined : (body.params?._meta?.progressToken as string | number | undefined);
  if (!Array.isArray(body) && body.id !== undefined && progressToken !== undefined && db.getBot(ctx.botId)?.provider === "cursor") {
    return new Response(withProgress(progressToken, handleRpc(body, ctx)), {
      headers: { "Content-Type": "text/event-stream", "Mcp-Session-Id": token },
    });
  }
  const batch = Array.isArray(body) ? body : [body];
  const responses = (await Promise.all(batch.map((r) => handleRpc(r, ctx)))).filter(Boolean);
  if (!responses.length) return new Response(null, { status: 202 });
  return Response.json(Array.isArray(body) ? responses : responses[0], {
    headers: { "Mcp-Session-Id": token },
  });
}

async function invoke(tool: ToolDef, args: unknown, ctx: TurnContext, callId: string) {
  logTurnEvent(ctx, callId, { type: "tool.call", toolName: tool.name });
  try {
    const out = await tool.run(args, ctx, callId);
    logTurnEvent(ctx, callId, { type: "tool.result", toolName: tool.name, outcome: "succeeded" });
    const { text, image, imageType } = typeof out === "string" ? { text: out, image: undefined, imageType: undefined } : out;
    const picture = image ? [{ type: "image", data: Buffer.from(image).toString("base64"), mimeType: imageType ?? "image/jpeg" }] : [];
    return { content: [{ type: "text", text }, ...picture] };
  } catch (e) {
    if (e instanceof ToolRejection || e instanceof VisualError || e instanceof screen.ScreenError || e instanceof computer.ComputerError) {
      console.warn(`mcp ${tool.name} rejected: ${e.code}`);
      logTurnEvent(ctx, callId, { type: "tool.result", toolName: tool.name, outcome: "rejected" });
      return { content: [{ type: "text", text: e.message }], isError: true };
    }
    logTurnEvent(ctx, callId, { type: "tool.result", toolName: tool.name, outcome: "error" });
    return { content: [{ type: "text", text: `Error: ${(e as Error).message}` }], isError: true };
  }
}

async function handleRpc(r: RpcRequest, ctx: TurnContext) {
  if (r.id === undefined) return null;
  const ok = (result: unknown) => ({ jsonrpc: "2.0", id: r.id, result });
  const fail = (code: number, message: string) => ({ jsonrpc: "2.0", id: r.id, error: { code, message } });
  switch (r.method) {
    case "initialize":
      return ok({
        protocolVersion: r.params?.protocolVersion ?? "2025-06-18",
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "fabsbot", version: VERSION },
        instructions: "Tools for working with the Fabs Bot team: message teammates, ask the user, share files, set status. Find the rest with tool_search and call them with tool_call.",
      });
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools: offeredToolSchemas({ includeApprove: includesApprove(db.getBot(ctx.botId)) }) });
    case "tools/call": {
      const callId = crypto.randomUUID();
      if (r.params?.name === "tool_call") {
        try {
          const inner = resolveToolCall(r.params?.arguments, ctx.botId);
          return ok(await invoke(inner.tool, inner.args, ctx, callId));
        } catch (e) {
          if (!(e instanceof ToolRejection)) throw e;
          logTurnEvent(ctx, callId, { type: "tool.call", toolName: "tool_call" });
          logTurnEvent(ctx, callId, { type: "tool.result", toolName: "tool_call", outcome: "rejected" });
          return ok({ content: [{ type: "text", text: e.message }], isError: true });
        }
      }
      const tool = tools.find((t) => t.name === r.params?.name && isAvailable(t));
      if (!tool) {
        logTurnEvent(ctx, callId, { type: "tool.call" });
        logTurnEvent(ctx, callId, { type: "tool.result", outcome: "rejected" });
        return fail(-32602, `Unknown tool ${r.params?.name}`);
      }
      return ok(await invoke(tool, r.params?.arguments ?? {}, ctx, callId));
    }
    default:
      return fail(-32601, `Method not found: ${r.method}`);
  }
}
