import { ChevronLeft } from "lucide-react-native";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Bot } from "../../../../shared/types";
import { openScreen } from "@/chat";
import { BotShape, ShapeCluster } from "@/components/BotShape";
import { Fade } from "@/components/Fade";
import { Glass } from "@/components/Glass";
import { MenuButton } from "@/components/MenuButton";
import { goBack } from "@/components/Page";
import { RoundButton } from "@/components/RoundButton";
import { Text } from "@/components/ui/text";

export const HEADER_HEIGHT = 88;
const PICTURE = 52;

export function ChatHeader({ threadId, title, members, direct, opens, onMenu }: { threadId: string; title: string; members: Bot[]; direct: boolean; opens: boolean; onMenu?(): void }) {
  const insets = useSafeAreaInsets();
  const solo = direct ? members[0] : undefined;
  const openPage = () => openScreen(solo ? { pathname: "/bot/[id]", params: { id: solo.id, chat: threadId } } : { pathname: "/group/[id]", params: { id: threadId } });
  return (
    <View pointerEvents="box-none" className="absolute inset-x-0 top-0" style={{ paddingTop: insets.top }}>
      <Fade edge="top" height={insets.top + HEADER_HEIGHT + 12} />
      <View pointerEvents="box-none" className="items-center px-4">
        <Pressable
          testID="chat-name"
          accessibilityRole={opens ? "button" : "header"}
          accessibilityLabel={title}
          accessibilityHint={opens ? (solo ? "Opens files, computer and routines" : "Shows the bots in this group") : undefined}
          disabled={!opens}
          onPress={openPage}
          className="group max-w-full items-center"
        >
          {solo ? <BotShape shape={solo.shape} color={solo.color} size={PICTURE} /> : <ShapeCluster bots={members} size={PICTURE} />}
          <Glass interactive={opens} className="-mt-1.5 min-h-9 max-w-full justify-center rounded-full px-3.5 py-1">
            <Text numberOfLines={1} maxFontSizeMultiplier={1.6} className="text-[17px] font-semibold">
              {title}
            </Text>
          </Glass>
        </Pressable>
      </View>
      <View className="absolute left-4" style={{ top: insets.top }}>
        {onMenu ? <MenuButton threadId={threadId} onPress={onMenu} /> : <RoundButton icon={ChevronLeft} label="Back" onPress={goBack} />}
      </View>
    </View>
  );
}
