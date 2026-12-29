import { useLocalSearchParams, useNavigation } from "expo-router";
import { useRef, useState } from "react";
import { Alert, type TextInputInstance } from "react-native";
import type { Bot } from "../../../../shared/types";
import { api } from "@/api";
import { BotForm, type BotLook } from "@/components/new-bot/BotForm";
import { Gone, goBack, Page } from "@/components/Page";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useStore } from "@/store";

function Edit({ bot }: { bot: Bot }) {
  const navigation = useNavigation();
  const connected = useStore((s) => s.connection === "connected");
  const input = useRef<TextInputInstance>(null);
  const [typed, setTyped] = useState<{ text: string; from: string }>();
  const [changes, setChanges] = useState<Partial<BotLook>>({});
  const [saving, setSaving] = useState(false);
  const look = { name: typed?.text ?? bot.name, shape: changes.shape ?? bot.shape, color: changes.color ?? bot.color };
  const name = look.name.trim();
  const ready = connected && !saving && !!name;

  const type = (text: string) => {
    const from = typed?.from ?? bot.name;
    setTyped(text === from ? undefined : { text, from });
  };

  const change = (next: Partial<BotLook>) => {
    if (next.name !== undefined) return type(next.name);
    const all = { ...changes, ...next };
    if (all.shape === bot.shape) delete all.shape;
    if (all.color === bot.color) delete all.color;
    setChanges(all);
  };

  const save = async () => {
    if (!ready) return;
    setSaving(true);
    try {
      await api<Bot>(`/api/bots/${bot.id}`, { method: "PUT", body: typed && name !== typed.from ? { ...changes, name } : changes });
      if (navigation.isFocused()) goBack();
    } catch (e) {
      if (navigation.isFocused()) Alert.alert(`Couldn't save ${bot.name}`, (e as Error).message);
      setSaving(false);
    }
  };

  return (
    <Page
      title="Edit bot"
      action={
        <Button disabled={!ready} onPress={() => void save()} className="min-h-11 rounded-full px-5">
          <Text className="text-[17px]">Done</Text>
        </Button>
      }
    >
      <BotForm look={look} input={input} disabled={saving} onChange={change} onSubmit={() => void save()} />
    </Page>
  );
}

export default function EditPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const bot = useStore((s) => s.bots.find((b) => b.id === id));
  return bot ? <Edit bot={bot} /> : <Gone what="bot" />;
}
