import { useFocusEffect, useLocalSearchParams } from "expo-router";
import { X } from "lucide-react-native";
import { type ReactNode, useState } from "react";
import type { Bot } from "../../../../shared/types";
import { Gone, Page } from "@/components/Page";
import { useUnreachable } from "@/components/settings/Section";
import { createDesk, type Desk } from "@/desk";
import { useStore } from "@/store";

export type DeskParams = { id: string; chat?: string };

type Props = { title?: string; closes?: boolean; children(bot: Bot, desk: Desk): ReactNode };

function BotDesk({ bot, title, closes, children }: Props & { bot: Bot }) {
  const [desk] = useState(() => createDesk(bot.id));
  useFocusEffect(desk.show);
  const unreachable = useUnreachable();
  const refreshing = desk.useContents((s) => s.refreshing);
  return (
    <Page title={title} icon={closes ? X : undefined} label={closes ? "Close" : undefined} refreshing={refreshing && !unreachable} onRefresh={() => void desk.refresh()}>
      {children(bot, desk)}
    </Page>
  );
}

export function DeskPage(props: Props) {
  const { id } = useLocalSearchParams<DeskParams>();
  const bot = useStore((s) => s.bots.find((b) => b.id === id));
  return bot ? <BotDesk bot={bot} {...props} /> : <Gone what="bot" />;
}
