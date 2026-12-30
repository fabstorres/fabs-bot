import { useNavigation } from "expo-router";
import { type ReactNode, useState } from "react";
import { Alert } from "react-native";
import type { Bot } from "../../../shared/types";
import { api } from "@/api";
import type { BotLook } from "@/components/new-bot/BotForm";
import { goBack, Page } from "@/components/Page";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useStore } from "@/store";

type Props = { title: string; bot: Bot; changes: Partial<BotLook>; children(saving: boolean, save: () => void): ReactNode };

export function EditPage({ title, bot, changes, children }: Props) {
  const navigation = useNavigation();
  const connected = useStore((s) => s.connection === "connected");
  const [saving, setSaving] = useState(false);
  const ready = connected && !saving && changes.name !== "";

  const save = async () => {
    if (!ready) return;
    setSaving(true);
    try {
      await api<Bot>(`/api/bots/${bot.id}`, { method: "PUT", body: changes });
      if (navigation.isFocused()) goBack();
    } catch (e) {
      if (navigation.isFocused()) Alert.alert(`Couldn't save ${bot.name}`, (e as Error).message);
      setSaving(false);
    }
  };

  return (
    <Page
      title={title}
      action={
        <Button disabled={!ready} onPress={() => void save()} className="min-h-11 rounded-full px-5">
          <Text className="text-[17px]">Done</Text>
        </Button>
      }
    >
      {children(saving, () => void save())}
    </Page>
  );
}
