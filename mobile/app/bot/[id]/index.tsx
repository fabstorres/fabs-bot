import { useLocalSearchParams } from "expo-router";
import { Clock, Folder, Monitor } from "lucide-react-native";
import { View } from "react-native";
import { screenStatus, shownSurface } from "../../../../shared/screens";
import type { Bot } from "../../../../shared/types";
import { openScreen } from "@/chat";
import { BotShape } from "@/components/BotShape";
import { ChatsSection } from "@/components/desk/ChatsSection";
import { DeskPage, type DeskParams } from "@/components/desk/DeskPage";
import { Group, LinkRow, useUnreachable } from "@/components/settings/Section";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import type { Desk } from "@/desk";
import { useScreenState } from "@/live-screen";
import { useNow } from "@/now";
import { useStore } from "@/store";

function Links({ bot, desk }: { bot: Bot; desk: Desk }) {
  const { chat } = useLocalSearchParams<DeskParams>();
  const surface = useStore((s) => shownSurface(s.computers, bot.id));
  const status = screenStatus(useScreenState(bot.id, surface), useNow(5_000));
  const routines = desk.useContents((s) => s.routines.data);
  const count = routines && (routines.length ? `${routines.filter((r) => r.enabled).length} on` : "None");
  const unreachable = useUnreachable();
  const params = { id: bot.id, chat };
  return (
    <Group>
      <LinkRow icon={Folder} label="Files" onPress={() => openScreen({ pathname: "/bot/[id]/files", params })} />
      <LinkRow icon={Monitor} label="Computer" value={unreachable ? undefined : status} onPress={() => openScreen({ pathname: "/bot/[id]/computer", params })} />
      <LinkRow icon={Clock} label="Routines" value={unreachable ? undefined : count} onPress={() => openScreen({ pathname: "/bot/[id]/routines", params })} />
    </Group>
  );
}

export default function BotPage() {
  const { chat } = useLocalSearchParams<DeskParams>();
  return (
    <DeskPage closes>
      {(bot, desk) => (
        <>
          <View className="items-center gap-3">
            <BotShape shape={bot.shape} color={bot.color} size={88} />
            <Text role="heading" className="text-center text-xl font-semibold">
              {bot.name}
            </Text>
            <Button variant="secondary" accessibilityLabel={`Edit ${bot.name}`} onPress={() => openScreen({ pathname: "/bot/[id]/edit", params: { id: bot.id } })} className="rounded-full bg-foreground/10 px-4">
              <Text>Edit</Text>
            </Button>
          </View>
          <Links bot={bot} desk={desk} />
          <ChatsSection bot={bot} openId={chat} />
        </>
      )}
    </DeskPage>
  );
}
