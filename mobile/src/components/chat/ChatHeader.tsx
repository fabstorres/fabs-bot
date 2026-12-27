import { router } from "expo-router";
import { ChevronLeft } from "lucide-react-native";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Bot } from "../../../../shared/types";
import { openScreen } from "@/chat";
import { BotShape, ShapeCluster } from "@/components/BotShape";
import { Fade } from "@/components/Fade";
import { Glass } from "@/components/Glass";
import { MenuButton } from "@/components/MenuButton";
import { RoundButton } from "@/components/RoundButton";
import { Text } from "@/components/ui/text";

export const HEADER_HEIGHT = 88;
const PICTURE = 52;

export function ChatHeader({ threadId, title, members, desk, onMenu }: { threadId: string; title: string; members: Bot[]; desk: boolean; onMenu?(): void }) {
  const insets = useSafeAreaInsets();
  const solo = members.length === 1 ? members[0] : undefined;
  const openDesk = () => openScreen({ pathname: "/desk/[id]", params: { id: threadId } });
  const back = () => (router.canGoBack() ? router.back() : router.replace("/"));
  return (
    <View pointerEvents="box-none" className="absolute inset-x-0 top-0" style={{ paddingTop: insets.top }}>
      <Fade edge="top" height={insets.top + HEADER_HEIGHT + 12} />
      <View pointerEvents="box-none" className="items-center px-4">
        <Pressable
          testID="chat-name"
          accessibilityRole={desk ? "button" : "header"}
          accessibilityLabel={title}
          accessibilityHint={desk ? "Opens files, screens and routines" : undefined}
          disabled={!desk}
          onPress={openDesk}
          className="group max-w-full items-center"
        >
          {solo ? <BotShape shape={solo.shape} color={solo.color} size={PICTURE} /> : <ShapeCluster bots={members} size={PICTURE} />}
          <Glass interactive={desk} className="-mt-1.5 min-h-9 max-w-full justify-center rounded-full px-3.5 py-1">
            <Text numberOfLines={1} maxFontSizeMultiplier={1.6} className="text-[17px] font-semibold">
              {title}
            </Text>
          </Glass>
        </Pressable>
      </View>
      <View className="absolute left-4" style={{ top: insets.top }}>
        {onMenu ? <MenuButton threadId={threadId} onPress={onMenu} /> : <RoundButton icon={ChevronLeft} label="Back" onPress={back} />}
      </View>
    </View>
  );
}
