import type { HourCycle } from "../../shared/clock";
import type { Bot, BotStatus, Thread } from "../../shared/types";

export type Flag = "needs" | "unread" | null;

export type Row =
  | { kind: "bot"; key: string; bot: Bot; latest?: Thread; pending?: Thread; flag: Flag; at: number }
  | { kind: "group"; key: string; thread: Thread; title: string; members: Bot[]; flag: Flag; at: number };

export const isDirectWith = (t: Thread, botId: string) => t.kind === "direct" && t.memberIds.length === 1 && t.memberIds[0] === botId;

export function threadTitle(t: Thread, bots: Bot[]) {
  if (t.title) return t.title;
  return t.memberIds.map((id) => bots.find((b) => b.id === id)?.name ?? "Former bot").join(", ");
}

const isLead = (row: Row) => row.kind === "bot" && row.bot.isTeamLead;

export function buildRows(bots: Bot[], threads: Thread[], search: string): Row[] {
  const query = search.trim().toLowerCase();
  const rows: Row[] = [
    ...bots.map((bot): Row => {
      const mine = threads.filter((t) => isDirectWith(t, bot.id)).sort((a, b) => b.updatedAt - a.updatedAt);
      const pending = threads.find((t) => t.needsYou && t.memberIds.includes(bot.id) && (t.kind === "backchannel" || isDirectWith(t, bot.id)));
      const flag: Flag = pending ? "needs" : mine.some((t) => t.unread > 0) ? "unread" : null;
      return { kind: "bot", key: bot.id, bot, latest: mine[0], pending, flag, at: Math.max(mine[0]?.updatedAt ?? bot.createdAt, pending?.updatedAt ?? 0) };
    }),
    ...threads
      .filter((t) => t.kind === "group")
      .map(
        (thread): Row => ({
          kind: "group",
          key: thread.id,
          thread,
          title: threadTitle(thread, bots),
          members: thread.memberIds.map((id) => bots.find((b) => b.id === id)).filter((b): b is Bot => !!b),
          flag: thread.needsYou ? "needs" : thread.unread > 0 ? "unread" : null,
          at: thread.updatedAt,
        }),
      ),
  ];
  const text = (r: Row) => (r.kind === "bot" ? `${r.bot.name} ${r.bot.label} ${r.bot.role} ${r.latest?.preview ?? ""}` : `${r.title} ${r.thread.preview}`);
  return rows.filter((r) => !query || text(r).toLowerCase().includes(query)).sort((a, b) => Number(isLead(b)) - Number(isLead(a)) || b.at - a.at);
}

const chatOf = (row: Row) => (row.kind === "group" ? row.thread : (row.pending ?? row.latest));

export const firstChat = (bots: Bot[], threads: Thread[]) => buildRows(bots, threads, "").map(chatOf).find((t) => !!t);

export const holds = (row: Row, thread: Thread) => (row.kind === "group" ? row.thread.id === thread.id : isDirectWith(thread, row.bot.id) || row.pending?.id === thread.id);

export function botNote(row: Extract<Row, { kind: "bot" }>, status: BotStatus | undefined, bots: Bot[]) {
  if (status && status.state !== "idle" && status.text) return { text: status.text, tone: status.state === "blocked" ? "blocked" : "muted" } as const;
  if (row.pending?.kind === "backchannel") return { text: `Waiting for you in ${threadTitle(row.pending, bots)}`, tone: "blocked" } as const;
  return { text: row.latest?.preview || row.bot.role, tone: "muted" } as const;
}

export function formatTime(ts: number, hourCycle: HourCycle) {
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", hourCycle });
  const diff = (now.getTime() - ts) / 86_400_000;
  if (diff < 6) return d.toLocaleDateString([], { weekday: "short" });
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
}
