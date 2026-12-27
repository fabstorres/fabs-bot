import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { ChevronLeft } from "lucide-react-native";
import { type ReactNode, useState } from "react";
import { Pressable, RefreshControl, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Bot, ScreenSurface } from "../../../shared/types";
import { BotShape } from "@/components/BotShape";
import { ChatsSection } from "@/components/desk/ChatsSection";
import { FilesSection } from "@/components/desk/FilesSection";
import { RoutinesSection } from "@/components/desk/RoutinesSection";
import { type HandOver, ScreenSection } from "@/components/desk/ScreenSection";
import { RoundButton } from "@/components/RoundButton";
import { useUnreachable } from "@/components/settings/Section";
import { Text } from "@/components/ui/text";
import { createDesk } from "@/desk";
import { useStore } from "@/store";
import { useTheme } from "@/theme";
import { cn } from "@/lib/utils";

function MemberPicker({ members, shown, onPick }: { members: Bot[]; shown: Bot; onPick(id: string): void }) {
  return (
    <View className="flex-row flex-wrap gap-1">
      {members.map((m) => (
        <Pressable
          key={m.id}
          accessibilityRole="button"
          accessibilityLabel={`Show ${m.name}`}
          accessibilityState={{ selected: m.id === shown.id }}
          onPress={() => onPick(m.id)}
          className={cn("size-11 items-center justify-center rounded-full border border-transparent active:bg-accent", m.id === shown.id && "border-border bg-accent")}
        >
          <BotShape shape={m.shape} color={m.color} size={28} />
        </Pressable>
      ))}
    </View>
  );
}

function BotDesk({ bot, threadId, handOver, takeOver, onScreenClose, picker }: { bot: Bot; threadId: string; handOver?: HandOver; takeOver: boolean; onScreenClose(): void; picker: ReactNode }) {
  const [desk] = useState(() => createDesk(bot.id));
  useFocusEffect(desk.show);
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const unreachable = useUnreachable();
  const refreshing = desk.useContents((s) => s.refreshing) && !unreachable;

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void desk.refresh()} tintColor={colors["muted-foreground"]} />}
      contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
    >
      <View className="gap-7 px-4 pt-3">
        {picker}
        <ScreenSection bot={bot} threadId={threadId} handOver={handOver} takeOver={takeOver} onClose={onScreenClose} />
        <FilesSection desk={desk} />
        <RoutinesSection bot={bot} desk={desk} />
        <ChatsSection bot={bot} openId={threadId} />
      </View>
    </ScrollView>
  );
}

export default function DeskPage() {
  const { id, takeOver, surface, messageId, partIndex } = useLocalSearchParams<{ id: string; takeOver?: string; surface?: ScreenSurface; messageId?: string; partIndex?: string }>();
  const insets = useSafeAreaInsets();
  const thread = useStore((s) => s.threads.find((t) => t.id === id));
  const bots = useStore((s) => s.bots);
  const [pickedId, setPickedId] = useState(takeOver);
  const [takesOver, setTakesOver] = useState(!!takeOver);
  const members = (thread?.memberIds ?? []).map((memberId) => bots.find((b) => b.id === memberId)).filter((b): b is Bot => !!b);
  const bot = members.find((b) => b.id === pickedId) ?? members[0];
  const handOver = surface && messageId && bot?.id === takeOver ? { surface, card: { messageId, partIndex: Number(partIndex) } } : undefined;
  const pick = (botId: string) => {
    setPickedId(botId);
    setTakesOver(false);
  };
  const back = () => (router.canGoBack() ? router.back() : router.replace("/"));

  return (
    <View className="flex-1 bg-background" style={{ paddingTop: insets.top }}>
      <View className="min-h-14 flex-row items-center gap-3 px-4 py-1.5">
        <RoundButton icon={ChevronLeft} label="Back" onPress={back} />
        <Text role="heading" numberOfLines={1} maxFontSizeMultiplier={1.6} className="flex-1 text-lg font-semibold">
          {bot?.name}
        </Text>
      </View>
      {bot ? (
        <BotDesk
          key={bot.id}
          bot={bot}
          threadId={id}
          handOver={handOver}
          takeOver={takesOver && !!handOver}
          onScreenClose={() => setTakesOver(false)}
          picker={members.length > 1 && <MemberPicker members={members} shown={bot} onPick={pick} />}
        />
      ) : (
        <View className="flex-1 items-center justify-center px-10">
          <Text role="alert" className="text-center text-muted-foreground">
            This {thread ? "bot" : "chat"} was deleted on your PC.
          </Text>
        </View>
      )}
    </View>
  );
}
