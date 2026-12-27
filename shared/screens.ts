import type { Message, ScreenState, ScreenSurface } from "./types";

const ACTIVE_MS = 20_000;

export function closedScreen(botId: string): ScreenState {
  return { botId, status: "closed", url: "", title: "", controller: "bot", activeAt: 0, updatedAt: 0 };
}

export const shownSurface = (computers: Record<string, ScreenState>, botId: string): ScreenSurface =>
  computers[botId] && computers[botId].status !== "closed" ? "computer" : "browser";

export const usingScreen = (s: ScreenState | undefined, now: number) =>
  !!s && s.status !== "closed" && s.controller === "bot" && now - s.activeAt < ACTIVE_MS;

export const screenStatus = (s: ScreenState, now: number) => (s.status === "closed" ? "Asleep" : usingScreen(s, now) ? "Active" : "Idle");

export const surfaceName = (surface: ScreenSurface) => (surface === "computer" ? "computer" : "screen");

export const displayUrl = (url: string) => url.replace(/^https?:\/\//, "").replace(/\/$/, "");

export function ago(ms: number) {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  return `${Math.floor(minutes / 60)} h ago`;
}

export function pendingHandOver(messages: Message[] | undefined, botId: string, surface: ScreenSurface) {
  for (const m of [...(messages ?? [])].reverse()) {
    const index = m.parts.findIndex((p) => p.type === "screen" && p.botId === botId && !p.outcome && (p.surface ?? "browser") === surface);
    if (index >= 0) return { messageId: m.id, index };
  }
  return null;
}
