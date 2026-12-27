import { Pressable, View } from "react-native";
import type { Bot } from "../../../../shared/types";
import { openThread } from "@/chat";
import { Group, Note, Section } from "@/components/settings/Section";
import { Text } from "@/components/ui/text";
import { useHourCycle } from "@/hour-cycle";
import { formatTime, threadTitle } from "@/rows";
import { useStore } from "@/store";

export function ChatsSection({ bot, openId }: { bot: Bot; openId: string }) {
  const hourCycle = useHourCycle();
  const bots = useStore((s) => s.bots);
  const threads = useStore((s) => s.threads);
  const others = threads.filter((t) => t.id !== openId && t.memberIds.includes(bot.id));
  return (
    <Section title="Other chats">
      {others.length ? (
        <Group>
          {others.map((t) => (
            <Pressable
              key={t.id}
              accessibilityRole="button"
              testID={`chat-${threadTitle(t, bots)}`}
              onPress={() => openThread(t.id)}
              className="min-h-12 flex-row items-center gap-3 px-4 py-2.5 active:bg-accent"
            >
              <View className="min-w-0 flex-1">
                <Text numberOfLines={1} className="text-base">
                  {threadTitle(t, bots)}
                </Text>
                {t.preview ? (
                  <Text numberOfLines={1} className="text-[13px] text-muted-foreground">
                    {t.preview}
                  </Text>
                ) : null}
              </View>
              <Text maxFontSizeMultiplier={1.6} className="text-xs text-muted-foreground">
                {formatTime(t.updatedAt, hourCycle)}
              </Text>
            </Pressable>
          ))}
        </Group>
      ) : (
        <Note>No other chats.</Note>
      )}
    </Section>
  );
}
