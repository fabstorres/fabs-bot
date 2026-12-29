import { Keyboard, KeyboardOff, X } from "lucide-react-native";
import { type ReactNode, useState } from "react";
import { type GestureResponderEvent, KeyboardAvoidingView, Modal, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Bot, ScreenSurface } from "../../../../shared/types";
import { type Card, finishHandOver } from "@/chat";
import { RoundButton } from "@/components/RoundButton";
import { useUnreachable } from "@/components/settings/Section";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { createFinger, type Point, type Size, spotOn } from "@/finger";
import { type LiveScreen, useScreenState } from "@/live-screen";
import { useStore } from "@/store";
import { useRelayoutOnTextSize } from "@/text-size";
import { useTheme } from "@/theme";
import { createTyping, type Typing } from "@/typing";
import { FileSheet } from "./FileSheet";
import { TypeField } from "./TypeField";

export const RATIO = 16 / 10;

const pointOf = ({ nativeEvent }: GestureResponderEvent) => ({ x: nativeEvent.locationX, y: nativeEvent.locationY });

function Stage({ live, typing, label, children }: { live: LiveScreen; typing: Typing | null; label: string; children: ReactNode }) {
  const [room, setRoom] = useState<Size>();
  const [finger] = useState(() => createFinger(live.send));
  const mine = live.useControl((s) => s.mine);
  if (!room) return <View className="flex-1" onLayout={(e) => setRoom(e.nativeEvent.layout)} />;
  const turned = !typing && room.height > room.width;
  const long = turned ? Math.min(room.height, room.width * RATIO) : Math.min(room.width, room.height * RATIO);
  const short = long / RATIO;
  const shown = turned ? { width: short, height: long } : { width: long, height: short };
  const spot = (point: Point) => spotOn(live.pageSize(), shown, turned, point);
  return (
    <View className="flex-1 items-center justify-center" onLayout={(e) => setRoom(e.nativeEvent.layout)}>
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={label}
        className="items-center justify-center"
        style={shown}
        onStartShouldSetResponder={() => mine}
        onResponderTerminationRequest={() => false}
        onResponderGrant={(e) => {
          typing?.settle();
          finger.down(pointOf(e), spot);
        }}
        onResponderStart={(e) => {
          if (e.nativeEvent.touches.length > 1) finger.lift();
        }}
        onResponderMove={(e) => finger.move(pointOf(e))}
        onResponderRelease={finger.up}
        onResponderTerminate={finger.lift}
      >
        <View pointerEvents="none" className="overflow-hidden rounded-lg bg-muted" style={{ width: long, height: short, transform: [{ rotate: turned ? "90deg" : "0deg" }] }}>
          {children}
        </View>
      </View>
    </View>
  );
}

type Props = { bot: Bot; surface: ScreenSurface; chat?: string; card?: Card; name: string; words?: string; old: boolean; live: LiveScreen; onClose(): void; children: ReactNode };

export function Enlarged({ bot, surface, chat, card, name, words, old, live, onClose, children }: Props) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const relayout = useRelayoutOnTextSize();
  const { mine, releasing, chooser } = live.useControl();
  const state = useScreenState(bot.id, surface);
  const connected = useStore((s) => s.connection === "connected");
  const unreachable = useUnreachable();
  const [keyboard, setKeyboard] = useState<Typing | null>(null);
  const typing = mine && !chooser ? keyboard : null;
  const elsewhere = state.controller === "user" && !mine && !releasing && !old;

  const take = () => {
    setKeyboard(null);
    live.take();
  };
  const handBack = () => void (chat ? finishHandOver(chat, bot.id, surface, live.release, card) : live.release());

  return (
    <Modal visible animationType="fade" presentationStyle="overFullScreen" backdropColor={colors.background} onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior="padding"
        keyboardVerticalOffset={-insets.bottom}
        className="flex-1 bg-background"
        style={{ paddingTop: insets.top, ...relayout }}
        onAccessibilityEscape={onClose}
      >
        <View className="min-h-14 flex-row items-center gap-3 px-4 py-1.5">
          <RoundButton icon={X} label="Close" onPress={onClose} />
          <Text role="status" numberOfLines={2} maxFontSizeMultiplier={1.6} className="flex-1 text-sm font-medium">
            {mine ? `You're in control. ${bot.name} is waiting.` : releasing ? "Handing back…" : elsewhere ? "You have control on another device." : (unreachable ?? name)}
          </Text>
        </View>
        <Stage live={live} typing={typing} label={[name, words].filter(Boolean).join(", ")}>
          {children}
        </Stage>
        <View className="flex-row items-center gap-2 px-4 pt-3" style={{ paddingBottom: insets.bottom + 8 }}>
          {mine ? (
            <>
              <RoundButton icon={typing ? KeyboardOff : Keyboard} label={typing ? "Hide keyboard" : "Show keyboard"} onPress={() => setKeyboard(typing ? null : createTyping(live.send))} />
              {typing && <TypeField typing={typing} onClose={() => setKeyboard(null)} />}
              <Button size="lg" accessibilityLabel={`Hand back to ${bot.name}`} onPress={handBack} className={typing ? "rounded-full px-4" : "flex-1 rounded-full"}>
                <Text numberOfLines={typing ? 1 : 2} maxFontSizeMultiplier={typing ? 1.4 : 2} className="shrink">
                  {typing ? "Hand back" : `Hand back to ${bot.name}`}
                </Text>
              </Button>
            </>
          ) : (
            <Button size="lg" disabled={state.status === "closed" || !connected || releasing} onPress={take} className="flex-1 rounded-full">
              <Text maxFontSizeMultiplier={2}>Take control</Text>
            </Button>
          )}
        </View>
        {chooser && <FileSheet key={chooser.id} screenName={name} chooser={chooser} live={live} />}
      </KeyboardAvoidingView>
    </Modal>
  );
}
