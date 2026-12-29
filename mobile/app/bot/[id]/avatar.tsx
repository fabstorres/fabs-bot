import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import type { Bot } from "../../../../shared/types";
import { EditPage } from "@/components/EditPage";
import { type BotLook, LookPicker } from "@/components/new-bot/BotForm";
import { Gone } from "@/components/Page";
import { useStore } from "@/store";

function Avatar({ bot }: { bot: Bot }) {
  const [changes, setChanges] = useState<Partial<BotLook>>({});

  const change = (next: Partial<BotLook>) => {
    const all = { ...changes, ...next };
    if (all.shape === bot.shape) delete all.shape;
    if (all.color === bot.color) delete all.color;
    setChanges(all);
  };

  return (
    <EditPage title="Avatar" bot={bot} changes={changes}>
      {(saving) => <LookPicker look={{ ...bot, ...changes }} disabled={saving} onChange={change} />}
    </EditPage>
  );
}

export default function AvatarPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const bot = useStore((s) => s.bots.find((b) => b.id === id));
  return bot ? <Avatar bot={bot} /> : <Gone what="bot" />;
}
