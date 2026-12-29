import type { ReactNode } from "react";
import { ActivityIndicator, View } from "react-native";
import { Drawer, useDrawerProgress } from "react-native-drawer-layout";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { openScreen } from "@/chat";
import { BotList } from "@/components/BotList";
import { ChatView } from "@/components/chat/ChatView";
import { MenuButton } from "@/components/MenuButton";
import { OfflineNote } from "@/components/OfflineNote";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { setDragging, setListOpen, useHome } from "@/home";
import { useStore } from "@/store";
import { useTheme } from "@/theme";

const CORNER = 44;
const SWIPE_EDGE = 80;
const WIDTH_NO_SWIPE_ENDS_ON = "80.01%";

const openList = () => setListOpen(true);
const closeList = () => setListOpen(false);
const startDragging = () => setDragging(true);
const stopDragging = () => setDragging(false);

function Card({ children }: { children: ReactNode }) {
  const progress = useDrawerProgress();
  const { colors } = useTheme();
  const style = useAnimatedStyle(() => ({ borderRadius: CORNER * progress.value }));
  return <Animated.View style={[{ flex: 1, overflow: "hidden", borderCurve: "continuous", backgroundColor: colors.background }, style]}>{children}</Animated.View>;
}

function NoChat() {
  const insets = useSafeAreaInsets();
  const loaded = useStore((s) => s.loaded);
  const offline = useStore((s) => s.offlineShown);
  const empty = useStore((s) => s.bots.length === 0);
  const hostname = useStore((s) => s.hostname) ?? "your PC";
  return (
    <View className="flex-1" style={{ paddingTop: insets.top }}>
      <View className="mb-2 flex-row px-4">
        <MenuButton onPress={openList} />
      </View>
      {offline && <OfflineNote />}
      <View className="flex-1 items-center justify-center gap-4 px-8" style={{ paddingBottom: insets.top + insets.bottom }}>
        {loaded ? (
          <>
            <Text className="text-center text-[17px] text-muted-foreground">{empty ? "No bots yet." : "Pick a bot to start chatting."}</Text>
            <Button onPress={() => (empty ? openScreen("/new-bot") : openList())} className="min-h-12 rounded-full px-6">
              <Text className="text-[17px]">{empty ? "Make a bot" : "Show bots"}</Text>
            </Button>
          </>
        ) : (
          !offline && (
            <>
              <ActivityIndicator />
              <Text className="text-center text-muted-foreground">Connecting to {hostname}…</Text>
            </>
          )
        )}
      </View>
    </View>
  );
}

export default function Home() {
  const { colors, dark } = useTheme();
  const threadId = useHome((s) => s.threadId);
  const listOpen = useHome((s) => s.listOpen);
  const loaded = useStore((s) => s.loaded);
  return (
    <Drawer
      open={listOpen}
      onOpen={openList}
      onClose={closeList}
      onGestureStart={startDragging}
      onGestureEnd={stopDragging}
      drawerType="back"
      swipeEdgeWidth={SWIPE_EDGE}
      overlayAccessibilityLabel="Close the list"
      overlayStyle={{ backgroundColor: dark ? "rgba(0,0,0,0.45)" : "rgba(0,0,0,0.12)", borderRadius: CORNER }}
      drawerStyle={{ width: WIDTH_NO_SWIPE_ENDS_ON }}
      style={{ backgroundColor: colors.sidebar }}
      renderDrawerContent={() => <BotList />}
    >
      <Card>{threadId && loaded ? <ChatView key={threadId} threadId={threadId} onMenu={openList} /> : <NoChat />}</Card>
    </Drawer>
  );
}
