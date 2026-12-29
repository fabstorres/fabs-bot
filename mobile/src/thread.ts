import type { HourCycle } from "../../shared/clock";
import { isCardAnswer, openQuestion } from "../../shared/questions";
import type { Bot, Message, MessagePart } from "../../shared/types";
import { cleanDisplayText } from "../../shared/visuals";
import { isPicture } from "./api";
import type { Card, Draft } from "./chat";

export type Item = { message: Message; time: string | null; author: boolean; gap: boolean; joinsAbove: boolean; joinsBelow: boolean };

type ToolPart = Extract<MessagePart, { type: "tool" }>;
export type FilePart = Extract<MessagePart, { type: "file" }>;
export type Group = { kind: "pictures"; files: FilePart[] } | { kind: "part"; part: MessagePart; index: number };

const TIME_GAP_MS = 30 * 60_000;
const SHOWN = new Set<string>(["text", "tool", "file", "html", "question", "approval", "screen", "webhook", "webhook-setup", "connector", "secret", "limit"]);

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

export function timeLabel(ts: number, hourCycle: HourCycle, now = new Date()) {
  const d = new Date(ts);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", hourCycle });
  const days = Math.round((startOfDay(now) - startOfDay(d)) / 86_400_000);
  if (days === 0) return `Today ${time}`;
  if (days === 1) return `Yesterday ${time}`;
  if (days < 7) return `${d.toLocaleDateString([], { weekday: "long" })} ${time}`;
  const year = d.getFullYear() === now.getFullYear() ? undefined : "numeric";
  return `${d.toLocaleDateString([], { month: "short", day: "numeric", year })}, ${time}`;
}

const isEmptyReply = (m: Message, bots: Bot[]) => m.status === "streaming" && groupParts(m.parts, bots, true).groups.length === 0;

const sameAuthor = (a: Message, b: Message) => a.author === b.author && a.botId === b.botId;

const joins = (a: Message | undefined, b: Message | undefined) => !!a && !!b && sameAuthor(a, b) && b.createdAt - a.createdAt <= TIME_GAP_MS;

export function buildItems(messages: Message[], bots: Bot[], multi: boolean, hourCycle: HourCycle): Item[] {
  const shown = messages.filter((m) => !isCardAnswer(m) && !isEmptyReply(m, bots));
  return shown
    .map((m, i) => {
      const prev = shown[i - 1];
      const time = !prev || m.createdAt - prev.createdAt > TIME_GAP_MS ? timeLabel(m.createdAt, hourCycle) : null;
      const changed = !prev || !sameAuthor(prev, m);
      return { message: m, time, author: multi && m.author === "bot" && (changed || !!time), gap: !!prev && changed, joinsAbove: joins(prev, m), joinsBelow: joins(m, shown[i + 1]) };
    })
    .reverse();
}

function openCard(messages: Message[], taken: Card[]): Card | null {
  const open = openQuestion(messages, (m, i) => taken.some((c) => c.messageId === m.id && c.partIndex === i));
  return open ? { messageId: open.message.id, partIndex: open.index } : null;
}

export const draftCard = (messages: Message[], draft: Draft, taken: Card[]) => (draft.card === undefined ? openCard(messages, taken) : draft.card);

export const exchangeTarget = (p: ToolPart, bots: Bot[]) => (/message_bot$/.test(p.name) ? bots.find((b) => p.summary.startsWith(`${b.name}: `)) : undefined);

export const routineName = (p: ToolPart) => (/schedule_routine$/.test(p.name) && p.status !== "error" && p.summary.startsWith("routine: ") ? p.summary.slice(9) : "");

export function groupParts(parts: MessagePart[], bots: Bot[], fromBot: boolean) {
  const groups: Group[] = [];
  let strippedVisual = false;
  let skipped = false;
  parts.forEach((p, index) => {
    if (p?.type === "answer") return;
    if (!p || !SHOWN.has(p.type)) {
      skipped = true;
      return;
    }
    if (p.type === "tool" && !routineName(p) && !exchangeTarget(p, bots)) return;
    if (p.type === "file" && isPicture(p.name)) {
      const last = groups[groups.length - 1];
      if (last?.kind === "pictures") last.files.push(p);
      else groups.push({ kind: "pictures", files: [p] });
      return;
    }
    if (p.type === "text") {
      const cleaned = fromBot ? cleanDisplayText(p.text) : { text: p.text, hadVisual: false };
      if (cleaned.hadVisual) strippedVisual = true;
      if (cleaned.text.trim()) groups.push({ kind: "part", part: { type: "text", text: cleaned.text }, index });
      return;
    }
    groups.push({ kind: "part", part: p, index });
  });
  return { groups, strippedVisual, skipped };
}
