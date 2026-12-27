import { useWindowDimensions, View } from "react-native";
import type { Bot, BotState, MessagePart } from "../../../../shared/types";
import { workingLabel } from "../../../../shared/working";
import { useChat, windowOf } from "@/chat";
import { BotShape } from "@/components/BotShape";
import { Text } from "@/components/ui/text";
import { useStore } from "@/store";

type ToolPart = Extract<MessagePart, { type: "tool" }>;

const ACTIVE: BotState[] = ["thinking", "working", "waiting", "blocked"];
const LINE_HEIGHT = 24;
const SHAPES = 4;

export function WorkingLine({ threadId, members }: { threadId: string; members: Bot[] }) {
  const { fontScale } = useWindowDimensions();
  const statuses = useStore((s) => s.statuses);
  const messages = useChat((s) => windowOf(s, threadId).messages);
  const busy = members.flatMap((bot) => {
    const reply = messages.findLast((m) => m.botId === bot.id && m.status === "streaming");
    const status = statuses[bot.id];
    const own = status?.threadId === threadId && ACTIVE.includes(status.state) ? status : undefined;
    if (!reply && !own) return [];
    const tool = reply?.parts.findLast((p): p is ToolPart => p.type === "tool");
    return [{ bot, state: own?.state ?? "working", doing: own?.text || (tool ? workingLabel(tool.name) : "Thinking…") }];
  });
  const atWork = busy.filter(({ state }) => state === "thinking" || state === "working");
  const named = atWork.length ? atWork : busy;
  const first = named[0];
  return (
    <View className="justify-center px-6" style={{ height: 30 + LINE_HEIGHT * fontScale }}>
      {first && (
        <View accessible accessibilityRole="progressbar" className="flex-row items-center gap-3">
          <View className="flex-row gap-1">
            {named.slice(0, SHAPES).map(({ bot, state }) => (
              <BotShape key={bot.id} shape={bot.shape} color={bot.color} size={26} state={state} />
            ))}
          </View>
          <Text numberOfLines={1} className="shrink text-[17px] leading-6 text-muted-foreground">
            {named.length > 1 ? `${named.length} bots are ${atWork.length ? "working" : "waiting"}` : members.length > 1 ? `${first.bot.name}: ${first.doing}` : first.doing}
          </Text>
        </View>
      )}
    </View>
  );
}
