import { Database } from "bun:sqlite";
import { join } from "node:path";
import { hasMarkerChars, stripVisualMarkers } from "../shared/visuals";
import { DATA_DIR } from "./config";
import { WEBHOOK_STOPPED } from "./webhook";
import type {
  Bot,
  Connector,
  ConnectorCheck,
  Message,
  MessagePart,
  Routine,
  SharedItem,
  Thread,
  ThreadKind,
  TurnUsage,
  TurnUsageRecord,
  UsageSummary,
  WebhookEncoding,
} from "../shared/types";

export const db = new Database(join(DATA_DIR, "fabs-bot.db"), { create: true });
db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");

db.exec(`
CREATE TABLE IF NOT EXISTS bots (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT '',
  instructions TEXT NOT NULL DEFAULT '',
  shape TEXT NOT NULL,
  color TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL DEFAULT '',
  cwd TEXT NOT NULL,
  autonomy TEXT NOT NULL DEFAULT 'full',
  connector_ids TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS deleted_bots (id TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS threads (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '',
  topic TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  preview TEXT NOT NULL DEFAULT '',
  unread INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS thread_members (
  thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  session_id TEXT,
  last_seen_seq INTEGER NOT NULL DEFAULT 0,
  context_hash TEXT,
  PRIMARY KEY (thread_id, bot_id)
);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  author TEXT NOT NULL,
  bot_id TEXT,
  from_bot_id TEXT,
  parts TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_thread ON messages(thread_id, seq);
CREATE TABLE IF NOT EXISTS routines (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT '',
  cron TEXT NOT NULL,
  prompt TEXT NOT NULL,
  thread_id TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_run_at INTEGER
);
CREATE TABLE IF NOT EXISTS connectors (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  preset TEXT NOT NULL DEFAULT 'custom',
  kind TEXT NOT NULL,
  command TEXT NOT NULL DEFAULT '',
  args TEXT NOT NULL DEFAULT '[]',
  env TEXT NOT NULL DEFAULT '{}',
  url TEXT NOT NULL DEFAULT '',
  headers TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS connector_checks (
  bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  connector_id TEXT NOT NULL REFERENCES connectors(id) ON DELETE CASCADE,
  state TEXT NOT NULL,
  tools TEXT NOT NULL DEFAULT '[]',
  detail TEXT NOT NULL DEFAULT '',
  checked_at INTEGER NOT NULL,
  PRIMARY KEY (bot_id, connector_id)
);
CREATE TABLE IF NOT EXISTS files (
  id TEXT PRIMARY KEY,
  thread_id TEXT,
  bot_id TEXT,
  path TEXT NOT NULL,
  name TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS thread_webhooks (
  thread_id TEXT PRIMARY KEY REFERENCES threads(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  secret TEXT NOT NULL DEFAULT '',
  header TEXT NOT NULL DEFAULT '',
  encoding TEXT NOT NULL DEFAULT 'hex',
  prefix TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at INTEGER NOT NULL,
  event_type TEXT NOT NULL,
  thread_id TEXT,
  thread_kind TEXT,
  actor_category TEXT NOT NULL,
  turn_id TEXT,
  call_id TEXT,
  approval_id TEXT,
  tool_name TEXT,
  outcome_code TEXT
);
CREATE INDEX IF NOT EXISTS events_thread ON events(thread_id, created_at);
CREATE TABLE IF NOT EXISTS turn_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at INTEGER NOT NULL,
  turn_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  bot_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL DEFAULT '',
  session_id TEXT,
  resumed INTEGER NOT NULL,
  prefix_hash TEXT NOT NULL,
  cache_broken INTEGER NOT NULL,
  system_prompt_bytes INTEGER NOT NULL,
  tool_count INTEGER NOT NULL,
  tool_schema_bytes INTEGER NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL,
  error TEXT
);
CREATE INDEX IF NOT EXISTS turn_usage_thread_bot ON turn_usage(thread_id, bot_id, id);
CREATE TABLE IF NOT EXISTS session_usage (
  thread_id TEXT NOT NULL,
  bot_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  input_tokens INTEGER NOT NULL,
  cache_read_tokens INTEGER NOT NULL,
  cache_write_tokens INTEGER NOT NULL,
  output_tokens INTEGER NOT NULL,
  cost_usd REAL,
  PRIMARY KEY (thread_id, bot_id, session_id)
);
CREATE TABLE IF NOT EXISTS saved_turns (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  asked_by TEXT REFERENCES saved_turns(id) ON DELETE CASCADE,
  opts TEXT NOT NULL,
  tries INTEGER NOT NULL DEFAULT 0,
  message_ids TEXT NOT NULL DEFAULT '[]',
  notes TEXT NOT NULL DEFAULT '[]',
  held TEXT NOT NULL DEFAULT '[]'
);
`);

const botColumns = db.query("PRAGMA table_info(bots)").all() as { name: string }[];
if (!botColumns.some((c) => c.name === "label")) db.exec("ALTER TABLE bots ADD COLUMN label TEXT NOT NULL DEFAULT ''");
if (!botColumns.some((c) => c.name === "is_team_lead")) db.exec("ALTER TABLE bots ADD COLUMN is_team_lead INTEGER NOT NULL DEFAULT 0");
const threadColumns = db.query("PRAGMA table_info(threads)").all() as { name: string }[];
if (!threadColumns.some((c) => c.name === "first_unread_id")) db.exec("ALTER TABLE threads ADD COLUMN first_unread_id TEXT; UPDATE threads SET first_unread_id = 'unknown' WHERE unread > 0");
if (!threadColumns.some((c) => c.name === "marked_unread")) db.exec("ALTER TABLE threads ADD COLUMN marked_unread INTEGER NOT NULL DEFAULT 0");
const memberColumns = db.query("PRAGMA table_info(thread_members)").all() as { name: string }[];
if (!memberColumns.some((c) => c.name === "context_hash")) db.exec("ALTER TABLE thread_members ADD COLUMN context_hash TEXT");
const sessionUsageColumns = db.query("PRAGMA table_info(session_usage)").all() as { name: string }[];
if (!sessionUsageColumns.some((c) => c.name === "cost_usd")) db.exec("ALTER TABLE session_usage ADD COLUMN cost_usd REAL");
const savedTurnColumns = db.query("PRAGMA table_info(saved_turns)").all() as { name: string }[];
if (!savedTurnColumns.some((c) => c.name === "held")) db.exec("ALTER TABLE saved_turns ADD COLUMN held TEXT NOT NULL DEFAULT '[]'");
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS bots_one_team_lead ON bots(is_team_lead) WHERE is_team_lead = 1");
db.exec("UPDATE bots SET provider = 'agy', model = '' WHERE provider = 'gemini'");

export const newId = () => crypto.randomUUID();
const now = () => Date.now();

export function getSetting(key: string): string | null {
  const row = db.query("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | null;
  return row?.value ?? null;
}
export function setSetting(key: string, value: string) {
  db.query("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}

const PINS = "sidebar.pins";
export const canPin = (id: string) => !!getBot(id) || getThread(id)?.kind === "group";
export function listPins(): string[] {
  const ids = JSON.parse(getSetting(PINS) ?? "[]") as string[];
  return ids.filter(canPin);
}
export function setPinned(id: string, pinned: boolean): string[] {
  const ids = listPins();
  const next = pinned ? [...new Set([...ids, id])] : ids.filter((other) => other !== id);
  setSetting(PINS, JSON.stringify(next));
  return next;
}

type BotRow = {
  id: string; name: string; label: string; role: string; instructions: string; shape: string; color: string;
  provider: string; model: string; cwd: string; autonomy: string; connector_ids: string; is_team_lead: number; created_at: number;
};
const toBot = (r: BotRow): Bot => ({
  id: r.id,
  name: r.name,
  label: r.label,
  role: r.role,
  instructions: r.instructions,
  shape: r.shape as Bot["shape"],
  color: r.color,
  provider: r.provider as Bot["provider"],
  model: r.model,
  cwd: r.cwd,
  autonomy: r.autonomy as Bot["autonomy"],
  connectorIds: JSON.parse(r.connector_ids),
  isTeamLead: r.is_team_lead === 1,
  createdAt: r.created_at,
});

export function listBots(): Bot[] {
  return (db.query("SELECT * FROM bots ORDER BY created_at").all() as BotRow[]).map(toBot);
}
export function getBot(id: string): Bot | null {
  const r = db.query("SELECT * FROM bots WHERE id = ?").get(id) as BotRow | null;
  return r ? toBot(r) : null;
}
export function findBotByName(name: string): Bot | null {
  const needle = name.trim().toLowerCase().replace(/^@/, "");
  return listBots().find((b) => b.name.toLowerCase() === needle || slug(b.name) === slug(needle)) ?? null;
}
export function teamLead(): Bot | null {
  return listBots().find((b) => b.isTeamLead) ?? null;
}
export const saveBot = db.transaction((bot: Omit<Bot, "createdAt"> & { createdAt?: number }): Bot => {
  if (bot.isTeamLead) db.query("UPDATE bots SET is_team_lead = 0 WHERE is_team_lead = 1 AND id != ?").run(bot.id);
  db.query(
    `INSERT INTO bots (id, name, label, role, instructions, shape, color, provider, model, cwd, autonomy, connector_ids, is_team_lead, created_at)
     VALUES ($id, $name, $label, $role, $instructions, $shape, $color, $provider, $model, $cwd, $autonomy, $connectorIds, $isTeamLead, $createdAt)
     ON CONFLICT(id) DO UPDATE SET name=$name, label=$label, role=$role, instructions=$instructions, shape=$shape, color=$color,
       provider=$provider, model=$model, cwd=$cwd, autonomy=$autonomy, connector_ids=$connectorIds, is_team_lead=$isTeamLead`,
  ).run({
    $id: bot.id,
    $name: bot.name,
    $label: bot.label,
    $role: bot.role,
    $instructions: bot.instructions,
    $shape: bot.shape,
    $color: bot.color,
    $provider: bot.provider,
    $model: bot.model,
    $cwd: bot.cwd,
    $autonomy: bot.autonomy,
    $connectorIds: JSON.stringify(bot.connectorIds),
    $isTeamLead: bot.isTeamLead ? 1 : 0,
    $createdAt: bot.createdAt ?? now(),
  });
  return getBot(bot.id)!;
});
export const wasDeleted = (botId: string) => !!db.query("SELECT 1 FROM deleted_bots WHERE id = ?").get(botId);
export const deleteBot = db.transaction((id: string) => {
  db.query("INSERT OR IGNORE INTO deleted_bots SELECT id FROM bots WHERE id = ?").run(id);
  db.query("DELETE FROM bots WHERE id = ?").run(id);
});

export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

type ThreadRow = {
  id: string; title: string; topic: string; kind: string; created_at: number; updated_at: number;
  preview: string; unread: number; first_unread_id: string | null; marked_unread: number;
};
function cleanPreview(threadId: string, preview: string): string {
  if (!hasMarkerChars(preview)) return preview;
  const last = db.query("SELECT author FROM messages WHERE thread_id = ? ORDER BY seq DESC LIMIT 1").get(threadId) as { author: string } | null;
  if (last?.author === "user") return preview;
  return stripVisualMarkers(preview) || "Visual";
}

function toThread(r: ThreadRow): Thread {
  const members = db
    .query("SELECT bot_id FROM thread_members WHERE thread_id = ? ORDER BY position")
    .all(r.id) as { bot_id: string }[];
  return {
    id: r.id,
    title: r.title,
    topic: r.topic,
    kind: r.kind as ThreadKind,
    memberIds: members.map((m) => m.bot_id),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    preview: cleanPreview(r.id, r.preview),
    unread: r.unread,
    firstUnreadId: r.first_unread_id ?? undefined,
    markedUnread: !!r.marked_unread,
    hasWebhook: !!getWebhook(r.id),
    needsYou: !!db
      .query(
        `SELECT 1 FROM messages m, json_each(m.parts) p
         WHERE m.thread_id = ?
           AND ((json_extract(p.value, '$.type') = 'question' AND json_extract(p.value, '$.answered') IS NULL
                 AND json_extract(p.value, '$.greeting') IS NULL)
             OR (json_extract(p.value, '$.type') = 'approval' AND json_extract(p.value, '$.decision') IS NULL)
             OR (json_extract(p.value, '$.type') = 'screen' AND json_extract(p.value, '$.outcome') IS NULL)
             OR (json_extract(p.value, '$.type') = 'connector' AND json_extract(p.value, '$.connected') IS NULL
                 AND json_extract(p.value, '$.closed') IS NULL)
             OR (json_extract(p.value, '$.type') = 'secret' AND COALESCE(json_extract(p.value, '$.status'), 'pending') = 'pending'))
         LIMIT 1`,
      )
      .get(r.id),
  };
}

export function listThreads(): Thread[] {
  return (db.query("SELECT * FROM threads ORDER BY updated_at DESC").all() as ThreadRow[]).map(toThread);
}
export function pageThreads(before: { updatedAt: number; id: string } | null, limit: number): Thread[] {
  const rows = before
    ? db
        .query("SELECT * FROM threads WHERE (updated_at, id) < (?, ?) ORDER BY updated_at DESC, id DESC LIMIT ?")
        .all(before.updatedAt, before.id, limit)
    : db.query("SELECT * FROM threads ORDER BY updated_at DESC, id DESC LIMIT ?").all(limit);
  return (rows as ThreadRow[]).map(toThread);
}
export function getThread(id: string): Thread | null {
  const r = db.query("SELECT * FROM threads WHERE id = ?").get(id) as ThreadRow | null;
  return r ? toThread(r) : null;
}
export function createThread(kind: ThreadKind, memberIds: string[], title = "", origin: EventOrigin = { actor: "system" }): Thread {
  const id = newId();
  const t = now();
  db.transaction(() => {
    db.query("INSERT INTO threads (id, title, kind, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(id, title, kind, t, t);
    memberIds.forEach((botId, i) =>
      db.query("INSERT INTO thread_members (thread_id, bot_id, position) VALUES (?, ?, ?)").run(id, botId, i),
    );
    logEvent({ type: "thread.create", threadId: id, threadKind: kind, ...origin });
  })();
  return getThread(id)!;
}
export function updateThread(id: string, patch: Partial<Pick<Thread, "title" | "topic" | "preview" | "unread" | "firstUnreadId" | "markedUnread" | "updatedAt">>) {
  const t = getThread(id);
  if (!t) return null;
  const next = { ...t, ...patch };
  db.query("UPDATE threads SET title = ?, topic = ?, preview = ?, unread = ?, first_unread_id = ?, marked_unread = ?, updated_at = ? WHERE id = ?").run(
    next.title,
    next.topic,
    next.preview,
    next.unread,
    next.unread ? (next.firstUnreadId ?? null) : null,
    next.unread && next.markedUnread ? 1 : 0,
    patch.updatedAt ?? (patch.preview !== undefined ? now() : t.updatedAt),
    id,
  );
  return getThread(id);
}
export function addUnread(message: Message, preview: string) {
  const t = getThread(message.threadId);
  if (!t) return null;
  const keep = t.firstUnreadId === "unknown" || (t.firstUnreadId && db.query("SELECT 1 FROM messages WHERE id = ? AND seq < ?").get(t.firstUnreadId, message.seq));
  return updateThread(t.id, { preview, unread: t.unread + 1, firstUnreadId: keep ? t.firstUnreadId : message.id });
}
export function addMember(threadId: string, botId: string) {
  const pos = (db.query("SELECT COALESCE(MAX(position) + 1, 0) AS n FROM thread_members WHERE thread_id = ?").get(threadId) as { n: number }).n;
  db.query("INSERT OR IGNORE INTO thread_members (thread_id, bot_id, position) VALUES (?, ?, ?)").run(threadId, botId, pos);
}
export const removeMember = db.transaction((threadId: string, botId: string) => {
  db.query("DELETE FROM saved_turns WHERE thread_id = ? AND bot_id = ?").run(threadId, botId);
  db.query("DELETE FROM thread_members WHERE thread_id = ? AND bot_id = ?").run(threadId, botId);
});
export function deleteThread(id: string, origin: EventOrigin = { actor: "system" }) {
  db.transaction(() => {
    const row = db.query("SELECT kind FROM threads WHERE id = ?").get(id) as { kind: ThreadKind } | null;
    if (!row) return;
    db.query("DELETE FROM threads WHERE id = ?").run(id);
    logEvent({ type: "thread.delete", threadId: id, threadKind: row.kind, ...origin });
  })();
}
/** The 1:1 thread between two bots that holds their private conversation. */
export function findBackchannel(a: string, b: string): Thread | null {
  const row = db
    .query(
      `SELECT t.id FROM threads t
       WHERE t.kind = 'backchannel'
         AND EXISTS (SELECT 1 FROM thread_members WHERE thread_id = t.id AND bot_id = ?)
         AND EXISTS (SELECT 1 FROM thread_members WHERE thread_id = t.id AND bot_id = ?)
       LIMIT 1`,
    )
    .get(a, b) as { id: string } | null;
  return row ? getThread(row.id) : null;
}

export function getMember(threadId: string, botId: string) {
  return db
    .query("SELECT session_id, last_seen_seq, context_hash FROM thread_members WHERE thread_id = ? AND bot_id = ?")
    .get(threadId, botId) as { session_id: string | null; last_seen_seq: number; context_hash: string | null } | null;
}
export function setMemberSession(threadId: string, botId: string, sessionId: string | null, lastSeenSeq: number, contextHash: string | null = null) {
  db.query("UPDATE thread_members SET session_id = ?, last_seen_seq = ?, context_hash = ? WHERE thread_id = ? AND bot_id = ?").run(
    sessionId,
    lastSeenSeq,
    contextHash,
    threadId,
    botId,
  );
}
export function resetSessionsForBot(botId: string) {
  db.query("UPDATE thread_members SET session_id = NULL, last_seen_seq = 0, context_hash = NULL WHERE bot_id = ?").run(botId);
}

type MessageRow = {
  id: string; thread_id: string; seq: number; author: string; bot_id: string | null; from_bot_id: string | null;
  parts: string; status: string; created_at: number;
};
const toMessage = (r: MessageRow): Message => ({
  id: r.id,
  threadId: r.thread_id,
  seq: r.seq,
  author: r.author as Message["author"],
  botId: r.bot_id,
  fromBotId: r.from_bot_id,
  parts: JSON.parse(r.parts),
  status: r.status as Message["status"],
  createdAt: r.created_at,
});

export function listMessages(threadId: string, afterSeq = 0): Message[] {
  return (
    db.query("SELECT * FROM messages WHERE thread_id = ? AND seq > ? ORDER BY seq").all(threadId, afterSeq) as MessageRow[]
  ).map(toMessage);
}
export function pageMessages(threadId: string, afterSeq: number, limit: number): Message[] {
  return (
    db
      .query("SELECT * FROM messages WHERE thread_id = ? AND seq > ? ORDER BY seq LIMIT ?")
      .all(threadId, afterSeq, limit) as MessageRow[]
  ).map(toMessage);
}
export function listMessagesBefore(threadId: string, beforeSeq: number, limit: number): Message[] {
  return (
    db
      .query("SELECT * FROM messages WHERE thread_id = ? AND seq < ? ORDER BY seq DESC LIMIT ?")
      .all(threadId, beforeSeq, limit) as MessageRow[]
  )
    .reverse()
    .map(toMessage);
}
export function getMessage(id: string): Message | null {
  const r = db.query("SELECT * FROM messages WHERE id = ?").get(id) as MessageRow | null;
  return r ? toMessage(r) : null;
}
export function lastSeq(threadId: string): number {
  return (db.query("SELECT MAX(seq) AS s FROM messages WHERE thread_id = ?").get(threadId) as { s: number | null }).s ?? 0;
}
function rewindSeenSeq(threadId: string) {
  db.query("UPDATE thread_members SET last_seen_seq = MIN(last_seen_seq, ?) WHERE thread_id = ?").run(lastSeq(threadId), threadId);
}
export function addMessage(m: {
  id?: string;
  threadId: string;
  author: Message["author"];
  botId?: string | null;
  fromBotId?: string | null;
  parts: MessagePart[];
  status?: Message["status"];
}): Message {
  const id = m.id ?? newId();
  const seq = lastSeq(m.threadId) + 1;
  db.query(
    "INSERT INTO messages (id, thread_id, seq, author, bot_id, from_bot_id, parts, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(id, m.threadId, seq, m.author, m.botId ?? null, m.fromBotId ?? null, JSON.stringify(m.parts), m.status ?? "done", now());
  return getMessage(id)!;
}
export function updateMessage(id: string, parts: MessagePart[], status?: Message["status"]) {
  if (status) db.query("UPDATE messages SET parts = ?, status = ? WHERE id = ?").run(JSON.stringify(parts), status, id);
  else db.query("UPDATE messages SET parts = ? WHERE id = ?").run(JSON.stringify(parts), id);
  return getMessage(id)!;
}
export function deleteMessage(id: string) {
  const row = db.query("SELECT thread_id FROM messages WHERE id = ?").get(id) as { thread_id: string } | null;
  db.query("DELETE FROM messages WHERE id = ?").run(id);
  if (row) rewindSeenSeq(row.thread_id);
}
export const INTERRUPTED = "Interrupted when Fabs Bot restarted.";
export function closeDanglingMessages() {
  const held = new Map(savedTurns().map((t) => [t.messageIds.at(-1), t.held]));
  const rows = db.query("SELECT * FROM messages WHERE status = 'streaming'").all() as MessageRow[];
  for (const m of rows.map(toMessage)) {
    const kind = getThread(m.threadId)?.kind ?? null;
    for (const p of m.parts)
      if (p.type === "approval" && !p.decision)
        logEvent({ type: "approval.decision", actor: "system", threadId: m.threadId, threadKind: kind, approvalId: p.requestId, outcome: "cancelled" });
    const parts: MessagePart[] = [...m.parts, ...(held.get(m.id) ?? [])].map((p) =>
      p.type === "approval" && !p.decision
        ? { ...p, decision: "deny" as const }
        : p.type === "webhook" && p.state === "sending"
          ? { ...p, state: "failed" as const, detail: WEBHOOK_STOPPED }
          : p.type === "tool" && p.status === "running"
            ? { ...p, status: "error" as const }
            : p.type === "screen" && !p.outcome
              ? { ...p, outcome: "closed" as const }
              : p,
    );
    const visible = parts.some((p) => (p.type === "text" ? Boolean(p.text.trim()) : p.type !== "tool"));
    if (!visible) parts.push({ type: "text", text: INTERRUPTED });
    updateMessage(m.id, parts, "error");
    if (!visible && lastSeq(m.threadId) === m.seq) updateThread(m.threadId, { preview: INTERRUPTED });
  }
}

export type SavedTurn = { id: string; threadId: string; botId: string; askedBy: string | null; opts: unknown; tries: number; messageIds: string[]; notes: string[]; held: MessagePart[] };
type SavedTurnRow = { id: string; thread_id: string; bot_id: string; asked_by: string | null; opts: string; tries: number; message_ids: string; notes: string; held: string };
const toSavedTurn = (r: SavedTurnRow): SavedTurn => ({
  id: r.id,
  threadId: r.thread_id,
  botId: r.bot_id,
  askedBy: r.asked_by,
  opts: JSON.parse(r.opts),
  tries: r.tries,
  messageIds: JSON.parse(r.message_ids),
  notes: JSON.parse(r.notes),
  held: JSON.parse(r.held),
});
export function saveTurn(threadId: string, botId: string, opts: object, askedBy: string | null = null): string {
  const id = newId();
  db.query(
    `INSERT INTO saved_turns (id, thread_id, bot_id, asked_by, opts)
     SELECT ?, t.id, b.id, (SELECT id FROM saved_turns WHERE id = ?), ? FROM threads t, bots b WHERE t.id = ? AND b.id = ?`,
  ).run(id, askedBy, JSON.stringify(opts), threadId, botId);
  return id;
}
export function startSavedTurn(id: string, messageIds: string[], opts: object) {
  db.query("UPDATE saved_turns SET tries = tries + 1, message_ids = ?, opts = ?, held = '[]' WHERE id = ?").run(JSON.stringify(messageIds), JSON.stringify(opts), id);
}
export function saveTurnOptions(id: string, opts: object) {
  db.query("UPDATE saved_turns SET opts = ? WHERE id = ?").run(JSON.stringify(opts), id);
}
export function holdParts(id: string, parts: MessagePart[]) {
  db.query("UPDATE saved_turns SET held = ? WHERE id = ?").run(JSON.stringify(parts), id);
}
export function waitSavedTurn(id: string, opts: object) {
  db.query("UPDATE saved_turns SET opts = ?, message_ids = '[]' WHERE id = ?").run(JSON.stringify(opts), id);
}
export function uncountTry(id: string) {
  db.query("UPDATE saved_turns SET tries = tries - 1 WHERE id = ?").run(id);
}
export function noteSavedTurn(id: string, note: string) {
  db.query("UPDATE saved_turns SET notes = json_insert(notes, '$[#]', ?) WHERE id = ?").run(note, id);
}
export function forgetTurn(id: string) {
  return db.query("DELETE FROM saved_turns WHERE id = ?").run(id).changes > 0;
}
export function forgetTurns(threadId: string) {
  db.query("DELETE FROM saved_turns WHERE thread_id = ?").run(threadId);
}
export function savedTurn(id: string): SavedTurn | null {
  const row = db.query("SELECT * FROM saved_turns WHERE id = ?").get(id) as SavedTurnRow | null;
  return row ? toSavedTurn(row) : null;
}
export function savedTurns(): SavedTurn[] {
  return (db.query("SELECT * FROM saved_turns ORDER BY rowid").all() as SavedTurnRow[]).map(toSavedTurn);
}

type RoutineRow = {
  id: string; bot_id: string; name: string; cron: string; prompt: string; thread_id: string | null;
  enabled: number; last_run_at: number | null;
};
const toRoutine = (r: RoutineRow): Routine => ({
  id: r.id,
  botId: r.bot_id,
  name: r.name,
  cron: r.cron,
  prompt: r.prompt,
  threadId: r.thread_id,
  enabled: !!r.enabled,
  lastRunAt: r.last_run_at,
  nextRunAt: null,
});
export function listRoutines(botId?: string): Routine[] {
  const rows = botId
    ? db.query("SELECT * FROM routines WHERE bot_id = ?").all(botId)
    : db.query("SELECT * FROM routines").all();
  return (rows as RoutineRow[]).map(toRoutine);
}
export function getRoutine(id: string): Routine | null {
  const r = db.query("SELECT * FROM routines WHERE id = ?").get(id) as RoutineRow | null;
  return r ? toRoutine(r) : null;
}
export function saveRoutine(r: Omit<Routine, "nextRunAt" | "lastRunAt"> & { lastRunAt?: number | null }): Routine {
  db.query(
    `INSERT INTO routines (id, bot_id, name, cron, prompt, thread_id, enabled, last_run_at)
     VALUES ($id, $botId, $name, $cron, $prompt, $threadId, $enabled, $lastRunAt)
     ON CONFLICT(id) DO UPDATE SET name=$name, cron=$cron, prompt=$prompt, thread_id=$threadId, enabled=$enabled`,
  ).run({
    $id: r.id,
    $botId: r.botId,
    $name: r.name,
    $cron: r.cron,
    $prompt: r.prompt,
    $threadId: r.threadId,
    $enabled: r.enabled ? 1 : 0,
    $lastRunAt: r.lastRunAt ?? null,
  });
  return getRoutine(r.id)!;
}
export function setRoutineEnabled(id: string, enabled: boolean): Routine | null {
  db.query("UPDATE routines SET enabled = ? WHERE id = ?").run(enabled ? 1 : 0, id);
  return getRoutine(id);
}
export function markRoutineRun(id: string, threadId: string) {
  db.query("UPDATE routines SET last_run_at = ?, thread_id = ? WHERE id = ?").run(now(), threadId, id);
}
export function deleteRoutine(id: string) {
  db.query("DELETE FROM routines WHERE id = ?").run(id);
}

type ConnectorRow = {
  id: string; name: string; preset: string; kind: string; command: string; args: string; env: string;
  url: string; headers: string; created_at: number;
};
const toConnector = (r: ConnectorRow): Connector => ({
  id: r.id,
  name: r.name,
  preset: r.preset,
  kind: r.kind as Connector["kind"],
  command: r.command,
  args: JSON.parse(r.args),
  env: JSON.parse(r.env),
  url: r.url,
  headers: JSON.parse(r.headers),
  createdAt: r.created_at,
});
export function listConnectors(): Connector[] {
  return (db.query("SELECT * FROM connectors ORDER BY created_at").all() as ConnectorRow[]).map(toConnector);
}
export function saveConnector(c: Omit<Connector, "createdAt">): Connector {
  db.query(
    `INSERT INTO connectors (id, name, preset, kind, command, args, env, url, headers, created_at)
     VALUES ($id, $name, $preset, $kind, $command, $args, $env, $url, $headers, $createdAt)
     ON CONFLICT(id) DO UPDATE SET name=$name, preset=$preset, kind=$kind, command=$command, args=$args, env=$env,
       url=$url, headers=$headers`,
  ).run({
    $id: c.id,
    $name: c.name,
    $preset: c.preset,
    $kind: c.kind,
    $command: c.command,
    $args: JSON.stringify(c.args),
    $env: JSON.stringify(c.env),
    $url: c.url,
    $headers: JSON.stringify(c.headers),
    $createdAt: now(),
  });
  return listConnectors().find((x) => x.id === c.id)!;
}
export function deleteConnector(id: string) {
  db.query("DELETE FROM connectors WHERE id = ?").run(id);
}

type CheckRow = { bot_id: string; connector_id: string; state: string; tools: string; detail: string; checked_at: number };
export function listChecks(): ConnectorCheck[] {
  return (db.query("SELECT * FROM connector_checks").all() as CheckRow[]).map((r) => ({
    botId: r.bot_id,
    connectorId: r.connector_id,
    state: r.state as ConnectorCheck["state"],
    tools: JSON.parse(r.tools),
    detail: r.detail,
    checkedAt: r.checked_at,
  }));
}
export function saveCheck(c: Omit<ConnectorCheck, "checkedAt">) {
  db.query(
    `INSERT INTO connector_checks (bot_id, connector_id, state, tools, detail, checked_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(bot_id, connector_id) DO UPDATE SET state = excluded.state, tools = excluded.tools, detail = excluded.detail, checked_at = excluded.checked_at`,
  ).run(c.botId, c.connectorId, c.state, JSON.stringify(c.tools), c.detail, now());
}
export function clearChecks(where: { botId?: string; connectorId?: string }) {
  if (where.botId) db.query("DELETE FROM connector_checks WHERE bot_id = ?").run(where.botId);
  if (where.connectorId) db.query("DELETE FROM connector_checks WHERE connector_id = ?").run(where.connectorId);
}

export type ThreadWebhook = { threadId: string; url: string; secret: string; header: string; encoding: WebhookEncoding; prefix: string };
type WebhookRow = { thread_id: string; url: string; secret: string; header: string; encoding: string; prefix: string };

export function getWebhook(threadId: string): ThreadWebhook | null {
  const r = db.query("SELECT * FROM thread_webhooks WHERE thread_id = ?").get(threadId) as WebhookRow | null;
  if (!r) return null;
  return { threadId: r.thread_id, url: r.url, secret: r.secret, header: r.header, encoding: r.encoding === "base64" ? "base64" : "hex", prefix: r.prefix };
}
export function saveWebhook(w: ThreadWebhook) {
  db.query(
    `INSERT INTO thread_webhooks (thread_id, url, secret, header, encoding, prefix, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(thread_id) DO UPDATE SET url = excluded.url, secret = excluded.secret, header = excluded.header,
       encoding = excluded.encoding, prefix = excluded.prefix, updated_at = excluded.updated_at`,
  ).run(w.threadId, w.url, w.secret, w.header, w.encoding, w.prefix, now());
}
export function deleteWebhook(threadId: string) {
  db.query("DELETE FROM thread_webhooks WHERE thread_id = ?").run(threadId);
}
export function webhookSent(threadId: string, requestId: string): boolean {
  return !!db
    .query(
      `SELECT 1 FROM messages m, json_each(m.parts) p
       WHERE m.thread_id = ? AND json_extract(p.value, '$.type') = 'webhook' AND json_extract(p.value, '$.requestId') = ?
       LIMIT 1`,
    )
    .get(threadId, requestId);
}

export type FileRow = {
  id: string; thread_id: string | null; bot_id: string | null; path: string; name: string; size: number; created_at: number;
};
export function addFile(f: Omit<FileRow, "id" | "created_at">): FileRow {
  const id = newId();
  db.query("INSERT INTO files (id, thread_id, bot_id, path, name, size, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
    id,
    f.thread_id,
    f.bot_id,
    f.path,
    f.name,
    f.size,
    now(),
  );
  return db.query("SELECT * FROM files WHERE id = ?").get(id) as FileRow;
}
export function getFile(id: string): FileRow | null {
  return db.query("SELECT * FROM files WHERE id = ?").get(id) as FileRow | null;
}

export function listShared(threadId: string): (SharedItem & { path: string })[] {
  return db
    .query(
      `SELECT f.id AS fileId, json_extract(p.value, '$.type') AS type, COALESCE(json_extract(p.value, '$.title'), f.name) AS name,
         f.size, m.bot_id AS botId, f.created_at AS sharedAt, f.path
       FROM messages m, json_each(m.parts) p JOIN files f ON f.id = json_extract(p.value, '$.fileId')
       WHERE m.thread_id = ? AND m.author = 'bot' AND json_extract(p.value, '$.type') IN ('file', 'html')
       ORDER BY f.created_at DESC, f.rowid DESC`,
    )
    .all(threadId) as (SharedItem & { path: string })[];
}

export const TOOL_NAMES = [
  "list_bots", "message_bot", "ask_user", "share_file", "show_html", "set_status", "set_topic", "notify_user", "list_threads",
  "read_thread", "schedule_routine", "list_routines", "delete_routine", "start_group", "invite_bot", "approve", "tool_search", "tool_call",
  "request_connector", "request_secret",
  "screen_open", "screen_read", "screen_click", "screen_type", "screen_press", "screen_scroll", "screen_wait", "screen_close",
  "screen_upload", "screen_hand_over", "send_webhook", "setup_webhook", "computer_open", "computer_screenshot", "computer_click", "computer_type",
  "computer_key", "computer_scroll", "computer_close", "computer_hand_over",
] as const;
export const EVENT_RETENTION_MS = 30 * 24 * 60 * 60_000;
const EVENT_PAGE_MAX = 500;

export type EventActor = "api" | "bot" | "scheduler" | "system";
export type EventOutcome = "rejected" | "denied" | "approved" | "bypassed" | "succeeded" | "error" | "cancelled";
export type EventOrigin = { actor: EventActor; turnId?: string | null; callId?: string | null };
export type TrailEvent = EventOrigin & {
  type: "tool.call" | "tool.result" | "approval.request" | "approval.decision" | "thread.create" | "thread.delete" | "routine.quiet";
  threadId: string | null;
  threadKind: ThreadKind | null;
  approvalId?: string | null;
  toolName?: string | null;
  outcome?: EventOutcome | null;
};

export function logEvent(e: TrailEvent) {
  const toolName = (TOOL_NAMES as readonly string[]).includes(e.toolName ?? "") ? (e.toolName ?? null) : null;
  db.query(
    `INSERT INTO events (created_at, event_type, thread_id, thread_kind, actor_category, turn_id, call_id, approval_id, tool_name, outcome_code)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(now(), e.type, e.threadId, e.threadKind, e.actor, e.turnId ?? null, e.callId ?? null, e.approvalId ?? null, toolName, e.outcome ?? null);
}

export function pruneEvents() {
  db.query("DELETE FROM events WHERE created_at < ?").run(now() - EVENT_RETENTION_MS);
}

export function listEvents(threadId: string, afterId: number, limit: number) {
  return db
    .query(
      `SELECT id, created_at AS createdAt, event_type AS type, thread_id AS threadId, thread_kind AS threadKind,
         actor_category AS actor, turn_id AS turnId, call_id AS callId, approval_id AS approvalId, tool_name AS toolName,
         outcome_code AS outcome
       FROM events
       WHERE (thread_id = ? OR call_id IN (SELECT call_id FROM events WHERE thread_id = ? AND call_id IS NOT NULL))
         AND id > ? AND created_at >= ?
       ORDER BY id LIMIT ?`,
    )
    .all(threadId, threadId, afterId, now() - EVENT_RETENTION_MS, Math.min(Math.max(limit, 1), EVENT_PAGE_MAX));
}

type TurnUsageRow = {
  id: number; created_at: number; turn_id: string; thread_id: string; bot_id: string; provider: string; model: string;
  session_id: string | null; resumed: number; prefix_hash: string; cache_broken: number; system_prompt_bytes: number;
  tool_count: number; tool_schema_bytes: number; input_tokens: number; cache_read_tokens: number; cache_write_tokens: number;
  output_tokens: number; cost_usd: number | null; error: string | null;
};
const toTurnUsage = (r: TurnUsageRow): TurnUsageRecord => ({
  id: r.id,
  createdAt: r.created_at,
  turnId: r.turn_id,
  threadId: r.thread_id,
  botId: r.bot_id,
  provider: r.provider as TurnUsageRecord["provider"],
  model: r.model,
  sessionId: r.session_id,
  resumed: r.resumed === 1,
  prefixHash: r.prefix_hash,
  cacheBroken: r.cache_broken === 1,
  systemPromptBytes: r.system_prompt_bytes,
  toolCount: r.tool_count,
  toolSchemaBytes: r.tool_schema_bytes,
  inputTokens: r.input_tokens,
  cacheReadTokens: r.cache_read_tokens,
  cacheWriteTokens: r.cache_write_tokens,
  outputTokens: r.output_tokens,
  costUsd: r.cost_usd,
  error: r.error,
});

export function recordTurnUsage(u: Omit<TurnUsageRecord, "id" | "createdAt">) {
  db.query(
    `INSERT INTO turn_usage (created_at, turn_id, thread_id, bot_id, provider, model, session_id, resumed, prefix_hash, cache_broken,
       system_prompt_bytes, tool_count, tool_schema_bytes, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, error)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    now(), u.turnId, u.threadId, u.botId, u.provider, u.model, u.sessionId, u.resumed ? 1 : 0, u.prefixHash, u.cacheBroken ? 1 : 0,
    u.systemPromptBytes, u.toolCount, u.toolSchemaBytes, u.inputTokens, u.cacheReadTokens, u.cacheWriteTokens, u.outputTokens, u.costUsd, u.error,
  );
}

export function lastTurnUsage(threadId: string, botId: string): TurnUsageRecord | null {
  const r = db.query("SELECT * FROM turn_usage WHERE thread_id = ? AND bot_id = ? ORDER BY id DESC LIMIT 1").get(threadId, botId) as TurnUsageRow | null;
  return r ? toTurnUsage(r) : null;
}

export function getSessionUsage(threadId: string, botId: string, sessionId: string): TurnUsage | null {
  const r = db
    .query("SELECT input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd FROM session_usage WHERE thread_id = ? AND bot_id = ? AND session_id = ?")
    .get(threadId, botId, sessionId) as { input_tokens: number; cache_read_tokens: number; cache_write_tokens: number; output_tokens: number; cost_usd: number | null } | null;
  return r
    ? { inputTokens: r.input_tokens, cacheReadTokens: r.cache_read_tokens, cacheWriteTokens: r.cache_write_tokens, outputTokens: r.output_tokens, costUsd: r.cost_usd }
    : null;
}

export function saveSessionUsage(threadId: string, botId: string, sessionId: string, u: TurnUsage) {
  db.query(
    `INSERT INTO session_usage (thread_id, bot_id, session_id, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(thread_id, bot_id, session_id) DO UPDATE SET
       input_tokens = excluded.input_tokens,
       cache_read_tokens = excluded.cache_read_tokens,
       cache_write_tokens = excluded.cache_write_tokens,
       output_tokens = excluded.output_tokens,
       cost_usd = excluded.cost_usd`,
  ).run(threadId, botId, sessionId, u.inputTokens, u.cacheReadTokens, u.cacheWriteTokens, u.outputTokens, u.costUsd);
}

export function listTurnUsage(where: { threadId?: string; botId?: string; limit?: number } = {}): TurnUsageRecord[] {
  const rows = db
    .query(
      `SELECT * FROM (
         SELECT * FROM turn_usage WHERE ($threadId IS NULL OR thread_id = $threadId) AND ($botId IS NULL OR bot_id = $botId)
         ORDER BY id DESC LIMIT $limit
       ) ORDER BY id`,
    )
    .all({ $threadId: where.threadId ?? null, $botId: where.botId ?? null, $limit: where.limit ?? 100 }) as TurnUsageRow[];
  return rows.map(toTurnUsage);
}

export function usageSummary(turns: TurnUsageRecord[]): UsageSummary {
  const sum = (list: TurnUsageRecord[], pick: (t: TurnUsageRecord) => number) => list.reduce((n, t) => n + pick(t), 0);
  const totalInput = (t: TurnUsageRecord) => t.inputTokens + t.cacheReadTokens + t.cacheWriteTokens;
  const hitRate = (list: TurnUsageRecord[]) => {
    const total = sum(list, totalInput);
    return total > 0 ? sum(list, (t) => t.cacheReadTokens) / total : 0;
  };
  const resumed = turns.filter((t) => t.resumed);
  const knownCosts = turns.filter((t) => t.costUsd !== null);
  return {
    turnCount: turns.length,
    resumedTurns: resumed.length,
    cacheBreaks: turns.filter((t) => t.cacheBroken).length,
    inputTokens: sum(turns, (t) => t.inputTokens),
    cacheReadTokens: sum(turns, (t) => t.cacheReadTokens),
    cacheWriteTokens: sum(turns, (t) => t.cacheWriteTokens),
    outputTokens: sum(turns, (t) => t.outputTokens),
    totalInputTokens: sum(turns, totalInput),
    cacheHitRate: hitRate(turns),
    resumedCacheHitRate: hitRate(resumed),
    costUsd: knownCosts.length > 0 ? sum(knownCosts, (t) => t.costUsd!) : null,
    costPartial: knownCosts.length > 0 && knownCosts.length < turns.length,
  };
}
