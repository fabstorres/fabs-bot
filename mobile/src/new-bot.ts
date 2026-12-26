import type { blankBot } from "../../shared/templates";
import type { Bot } from "../../shared/types";

export type BotDraft = typeof blankBot;

export const madeSince = (before: ReadonlySet<string>, bots: Bot[], draft: BotDraft) =>
  bots.find((b) => !before.has(b.id) && b.name === draft.name && b.shape === draft.shape && b.color === draft.color);
