import type { CSSProperties } from "react";
import type { Bot } from "../../../shared/types";
import { BotAvatar } from "./BotAvatar";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

function isDark(hex: string) {
  const n = Number.parseInt(hex.slice(1, 7), 16);
  return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) < 64;
}

const AVATAR_RING = "[filter:drop-shadow(1px_0_0_currentColor)_drop-shadow(-1px_0_0_currentColor)_drop-shadow(0_1px_0_currentColor)_drop-shadow(0_-1px_0_currentColor)]";
const ACCENT_AVATAR_RING =
  "[[data-accent=bot]_.bubble-user_&]:[filter:drop-shadow(1px_0_0_currentColor)_drop-shadow(-1px_0_0_currentColor)_drop-shadow(0_1px_0_currentColor)_drop-shadow(0_-1px_0_currentColor)]";

export function MentionChip({ bot, onClick }: { bot: Bot; onClick?: () => void }) {
  const dark = isDark(bot.color);
  const style = dark ? undefined : ({ "--mention": `color-mix(in oklab, ${bot.color} var(--mention-tint, 70%), currentColor)` } as CSSProperties);
  const className = cn(
    "inline rounded-sm px-px py-0 text-[1em] font-semibold",
    dark ? "text-inherit" : "text-(--mention) [[data-accent=bot]_.bubble-user_&]:text-inherit",
  );
  const body = (
    <>
      <BotAvatar
        shape={bot.shape}
        color={bot.color}
        size={15}
        className={cn("mr-1 align-[-0.15em]", dark ? AVATAR_RING : ACCENT_AVATAR_RING)}
      />
      {bot.name}
    </>
  );
  if (!onClick) {
    return (
      <Badge variant="ghost" className={className} style={style} data-mention={bot.id}>
        {body}
      </Badge>
    );
  }
  return (
    <Badge
      asChild
      variant="ghost"
      className={`${className} cursor-pointer underline-offset-2 hover:underline`}
      style={style}
      data-mention={bot.id}
    >
      <button type="button" aria-label={`@${bot.name}`} title={`Open ${bot.name}`} onClick={onClick}>
        {body}
      </button>
    </Badge>
  );
}
