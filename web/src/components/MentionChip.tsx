import type { Bot } from "../../../shared/types";
import { BotAvatar } from "./BotAvatar";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

function isDark(hex: string) {
  const n = Number.parseInt(hex.slice(1, 7), 16);
  return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) < 64;
}

export function MentionChip({ bot, onClick }: { bot: Bot; onClick?: () => void }) {
  const dark = isDark(bot.color);
  const style = { color: dark ? "inherit" : `color-mix(in oklab, ${bot.color} 70%, currentColor)` };
  const className = "inline rounded-sm px-px py-0 text-[1em] font-semibold";
  const body = (
    <>
      <BotAvatar
        shape={bot.shape}
        color={bot.color}
        size={15}
        className={cn("mr-1 align-[-0.15em]", dark && "[filter:drop-shadow(1px_0_0_currentColor)_drop-shadow(-1px_0_0_currentColor)_drop-shadow(0_1px_0_currentColor)_drop-shadow(0_-1px_0_currentColor)]")}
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
