import type { LimitsProviderId } from "./types";

export const LIMITS_PROVIDERS: Record<LimitsProviderId, { label: string; unavailable: string }> = {
  claude: {
    label: "Claude Code",
    unavailable: "Claude Code doesn't report usage limits for this login. Sign in with a Claude subscription to see them.",
  },
  codex: {
    label: "Codex",
    unavailable: "Codex doesn't report usage limits for this login. Sign in with ChatGPT to see them.",
  },
  agy: {
    label: "Antigravity CLI",
    unavailable: `Antigravity CLI isn't signed in on this PC. Run "agy login" in a terminal to see its limits.`,
  },
};

export const percentLeft = (usedPercent: number) => Math.round(Math.min(100, Math.max(0, 100 - usedPercent)));

export function timeSpan(ms: number) {
  const mins = Math.max(0, Math.round(ms / 60_000));
  const days = Math.floor(mins / 1440);
  const hours = Math.floor((mins % 1440) / 60);
  if (days) return hours ? `${days}d ${hours}h` : `${days}d`;
  if (hours) return mins % 60 ? `${hours}h ${mins % 60}m` : `${hours}h`;
  return mins ? `${mins}m` : "under a minute";
}
