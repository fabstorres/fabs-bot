import { isCardAnswer, openQuestion } from "../../shared/questions";
import type { Bot, Message, MessagePart } from "../../shared/types";
import { cleanDisplayText } from "../../shared/visuals";
import { isPicture } from "./api";
import type { Card, Draft } from "./chat";

export type Item = { message: Message; time: string | null; author: boolean; gap: boolean };

type ToolPart = Extract<MessagePart, { type: "tool" }>;
export type FilePart = Extract<MessagePart, { type: "file" }>;
export type Group = { kind: "pictures"; files: FilePart[] } | { kind: "part"; part: MessagePart; index: number };

const TIME_GAP_MS = 30 * 60_000;
const SHOWN = new Set<string>(["text", "tool", "file", "html", "question", "approval", "screen", "webhook", "webhook-setup", "connector", "secret", "limit"]);

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

export function timeLabel(ts: number, now = new Date()) {
  const d = new Date(ts);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const days = Math.round((startOfDay(now) - startOfDay(d)) / 86_400_000);
  if (days === 0) return `Today ${time}`;
  if (days === 1) return `Yesterday ${time}`;
  if (days < 7) return `${d.toLocaleDateString([], { weekday: "long" })} ${time}`;
  const year = d.getFullYear() === now.getFullYear() ? undefined : "numeric";
  return `${d.toLocaleDateString([], { month: "short", day: "numeric", year })}, ${time}`;
}

export function buildItems(messages: Message[], multi: boolean): Item[] {
  const shown = messages.filter((m) => !isCardAnswer(m));
  return shown
    .map((m, i) => {
      const prev = shown[i - 1];
      const time = !prev || m.createdAt - prev.createdAt > TIME_GAP_MS ? timeLabel(m.createdAt) : null;
      const changed = !prev || prev.author !== m.author || prev.botId !== m.botId;
      return { message: m, time, author: multi && m.author === "bot" && (changed || !!time), gap: !!prev && changed };
    })
    .reverse();
}

export function isOpenCard(messages: Message[], card: Card) {
  const part = messages.find((m) => m.id === card.messageId)?.parts[card.partIndex];
  return part?.type === "question" && part.answered === undefined;
}

function activeCard(messages: Message[], picked: Card | null): Card | null {
  if (picked && isOpenCard(messages, picked)) return picked;
  const open = openQuestion(messages);
  return open ? { messageId: open.message.id, partIndex: open.index } : null;
}

export const draftCard = (messages: Message[], draft: Draft) => (draft.text.trim() ? draft.card : activeCard(messages, draft.card));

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
