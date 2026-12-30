import { useLocalSearchParams } from "expo-router";
import { Pencil } from "lucide-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import type { Bot } from "../../../../shared/types";
import { openScreen } from "@/chat";
import { BotShape } from "@/components/BotShape";
import { EditPage } from "@/components/EditPage";
import { Gone } from "@/components/Page";
import { Group, LinkRow, Section } from "@/components/settings/Section";
import { Input } from "@/components/ui/input";
import { useStore } from "@/store";
import { useTheme } from "@/theme";

function Edit({ bot }: { bot: Bot }) {
  const { colors } = useTheme();
  const [typed, setTyped] = useState<{ text: string; from: string }>();
  const name = typed?.text.trim();
  const openAvatar = () => openScreen({ pathname: "/bot/[id]/avatar", params: { id: bot.id } });

  const type = (text: string) => {
    const from = typed?.from ?? bot.name;
    setTyped(text === from ? undefined : { text, from });
  };

  return (
    <EditPage title="Edit bot" bot={bot} changes={typed && name !== typed.from ? { name } : {}}>
      {(saving, save) => (
        <>
          <Pressable accessibilityRole="button" accessibilityLabel="Change avatar" disabled={saving} onPress={openAvatar} className="self-center active:opacity-80">
            <BotShape shape={bot.shape} color={bot.color} size={88} />
            <View className="absolute -right-3 -bottom-3 size-10 items-center justify-center rounded-full border border-border bg-sheet">
              <Pencil size={18} color={colors.foreground} />
            </View>
          </Pressable>
          <Section title="Name">
            <Input
              value={typed?.text ?? bot.name}
              editable={!saving}
              onChangeText={type}
              onSubmitEditing={save}
              placeholder="Name"
              accessibilityLabel="Name"
              testID="bot-name"
              autoCorrect={false}
              returnKeyType="done"
              className="h-auto min-h-[52px] rounded-[20px] border-0 bg-card px-4 py-3 text-[17px] shadow-none dark:bg-card"
            />
          </Section>
          <Section title="Appearance">
            <Group>
              <LinkRow label="Avatar" disabled={saving} onPress={openAvatar} />
            </Group>
          </Section>
        </>
      )}
    </EditPage>
  );
}

export default function EditBotPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const bot = useStore((s) => s.bots.find((b) => b.id === id));
  return bot ? <Edit bot={bot} /> : <Gone what="bot" />;
}
