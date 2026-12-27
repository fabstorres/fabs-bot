import { router } from "expo-router";
import { ChevronLeft, Monitor } from "lucide-react-native";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import type { Bot, BotState } from "../../../../shared/types";
import { openScreen } from "@/chat";
import { BotShape, ShapeCluster } from "@/components/BotShape";
import { RoundButton } from "@/components/RoundButton";
import { Text } from "@/components/ui/text";
import { useStore } from "@/store";
import { useTheme } from "@/theme";

const ACTIVE: BotState[] = ["thinking", "working", "waiting", "blocked"];
export const HEADER_HEIGHT = 60;

function Fade({ height }: { height: number }) {
  const { colors } = useTheme();
  return (
    <View pointerEvents="none" className="absolute inset-x-0 top-0" style={{ height }}>
      <Svg width="100%" height="100%">
        <Defs>
          <LinearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0.4" stopColor={colors.background} stopOpacity={1} />
            <Stop offset="0.7" stopColor={colors.background} stopOpacity={0.85} />
            <Stop offset="1" stopColor={colors.background} stopOpacity={0} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#fade)" />
      </Svg>
    </View>
  );
}

export function ChatHeader({ threadId, title, members, desk }: { threadId: string; title: string; members: Bot[]; desk: boolean }) {
  const insets = useSafeAreaInsets();
  const statuses = useStore((s) => s.statuses);
  const busy = members.map((bot) => ({ bot, status: statuses[bot.id] })).find(({ status }) => status?.threadId === threadId && ACTIVE.includes(status.state) && status.text);
  const doing = busy ? (members.length > 1 ? `${busy.bot.name}: ${busy.status!.text}` : busy.status!.text) : null;
  const solo = members.length === 1 ? members[0] : undefined;
  const openDesk = () => openScreen({ pathname: "/desk/[id]", params: { id: threadId } });
  const back = () => (router.canGoBack() ? router.back() : router.replace("/"));
  return (
    <View pointerEvents="box-none" className="absolute inset-x-0 top-0" style={{ paddingTop: insets.top + 4 }}>
      <Fade height={insets.top + HEADER_HEIGHT + 12} />
      <View pointerEvents="box-none" className="flex-row items-center gap-2 px-4">
        <RoundButton icon={ChevronLeft} label="Back" onPress={back} />
        <View
          accessible
          accessibilityRole="header"
          accessibilityLabel={[title, doing].filter(Boolean).join(", ")}
          className="min-h-11 min-w-0 shrink flex-row items-center gap-2 rounded-full border border-border bg-background py-1 pr-4 pl-1.5"
        >
          {solo ? <BotShape shape={solo.shape} color={solo.color} size={30} state={statuses[solo.id]?.state} /> : <ShapeCluster bots={members} size={30} />}
          <View className="min-w-0 shrink">
            <Text numberOfLines={1} maxFontSizeMultiplier={1.6} className="text-[15px] font-semibold">
              {title}
            </Text>
            {doing && (
              <Text numberOfLines={1} maxFontSizeMultiplier={1.6} className="text-xs text-muted-foreground">
                {doing}
              </Text>
            )}
          </View>
        </View>
        {desk && (
          <View className="ml-auto">
            <RoundButton icon={Monitor} label={solo ? `Open ${solo.name}'s desk` : "Open the bots' desks"} onPress={openDesk} />
          </View>
        )}
      </View>
    </View>
  );
}
