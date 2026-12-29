import { useLocalSearchParams } from "expo-router";
import { ChevronRight, X } from "lucide-react-native";
import { Pressable, View } from "react-native";
import type { Bot } from "../../../shared/types";
import { openScreen } from "@/chat";
import { BotShape, ShapeCluster } from "@/components/BotShape";
import { Gone, Page } from "@/components/Page";
import { Group, Section } from "@/components/settings/Section";
import { Text } from "@/components/ui/text";
import { threadTitle } from "@/rows";
import { useStore } from "@/store";
import { useTheme } from "@/theme";

export default function GroupPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors } = useTheme();
  const bots = useStore((s) => s.bots);
  const thread = useStore((s) => s.threads.find((t) => t.id === id));
  if (!thread) return <Gone what="chat" />;
  const members = thread.memberIds.map((botId) => bots.find((b) => b.id === botId)).filter((b): b is Bot => !!b);
  return (
    <Page icon={X} label="Close">
      <View className="items-center gap-3">
        <ShapeCluster bots={members} size={88} />
        <Text role="heading" className="text-center text-xl font-semibold">
          {threadTitle(thread, bots)}
        </Text>
      </View>
      <Section title="Bots">
        <Group>
          {members.map((bot) => (
            <Pressable
              key={bot.id}
              accessibilityRole="button"
              accessibilityLabel={bot.name}
              testID={`member-${bot.name}`}
              onPress={() => openScreen({ pathname: "/bot/[id]", params: { id: bot.id, chat: id } })}
              className="min-h-[52px] flex-row items-center gap-3 px-4 py-2 active:bg-foreground/5"
            >
              <BotShape shape={bot.shape} color={bot.color} size={32} />
              <Text numberOfLines={1} className="flex-1 text-[17px]">
                {bot.name}
              </Text>
              <ChevronRight size={18} color={colors["muted-foreground"]} />
            </Pressable>
          ))}
        </Group>
      </Section>
    </Page>
  );
}
