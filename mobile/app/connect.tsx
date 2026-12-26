import { useCameraPermissions } from "expo-camera";
import { router, useIsFocused } from "expo-router";
import { useRef, useState } from "react";
import { AccessibilityInfo, AppState, KeyboardAvoidingView, ScrollView, type ScrollViewInstance, useWindowDimensions, View } from "react-native";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { create } from "zustand";
import { COLORS, SHAPES } from "../../shared/templates";
import { BotShape } from "@/components/BotShape";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { pair } from "@/connection";
import { readPairingLink } from "@/pairing";
import { useStore } from "@/store";
import { useAccessibilityText } from "@/text-size";

const useReduceMotion = create<boolean | null>(() => null);
void AccessibilityInfo.isReduceMotionEnabled().then(
  (on) => {
    if (useReduceMotion.getState() === null) useReduceMotion.setState(on);
  },
  () => undefined,
);
AccessibilityInfo.addEventListener("reduceMotionChanged", (on) => useReduceMotion.setState(on));

const useAppActive = create(() => AppState.currentState === "active");
AppState.addEventListener("change", (state) => useAppActive.setState(state === "active"));

const SHORT_SCREEN = 700;

const TURN = {
  animationName: { from: { transform: [{ rotate: "0deg" }] }, to: { transform: [{ rotate: "360deg" }] } },
  animationDuration: "45s",
  animationTimingFunction: "linear",
  animationIterationCount: "infinite",
} as const;

const BOTS = [
  { size: 64, tilt: 12 },
  { size: 72, tilt: -8 },
  { size: 66, tilt: 14 },
  { size: 58, tilt: -14 },
  { size: 54, tilt: -6 },
  { size: 64, tilt: -12 },
  { size: 70, tilt: -10 },
  { size: 60, tilt: 8 },
  { size: 68, tilt: 14 },
  { size: 56, tilt: -4 },
];

function Shapes() {
  const { width, height } = useWindowDimensions();
  const focused = useIsFocused();
  const reduceMotion = useReduceMotion();
  const active = useAppActive();
  const animationPlayState = focused && active && reduceMotion === false ? "running" : "paused";
  const radius = Math.min(width * 0.56, height * 0.29);
  return (
    <View pointerEvents="none" accessibilityElementsHidden className="absolute inset-0 items-center justify-center">
      <Animated.View style={{ ...TURN, animationPlayState }}>
        {BOTS.map(({ size, tilt }, i) => {
          const angle = (i / BOTS.length) * 2 * Math.PI - Math.PI / 2;
          const spot = { left: radius * Math.cos(angle) - size / 2, top: radius * Math.sin(angle) - size / 2 };
          return (
            <Animated.View key={i} style={{ position: "absolute", ...spot, ...TURN, animationPlayState, animationDirection: "reverse" }}>
              <View style={{ transform: [{ rotate: `${tilt}deg` }] }}>
                <BotShape shape={SHAPES[i]!} color={COLORS[i]!} size={size} />
              </View>
            </Animated.View>
          );
        })}
      </Animated.View>
    </View>
  );
}

export default function Connect() {
  const insets = useSafeAreaInsets();
  const { height, fontScale } = useWindowDimensions();
  const accessibilityText = useAccessibilityText();
  const scroll = useRef<ScrollViewInstance>(null);
  const notice = useStore((s) => s.notice);
  const pairing = useStore((s) => s.pairing);
  const [pasting, setPasting] = useState(false);
  const [link, setLink] = useState("");
  const [permission, requestPermission] = useCameraPermissions();
  const textKey = pasting ? "pasting" : fontScale;

  const scan = async () => {
    const result = permission?.granted ? permission : await requestPermission();
    if (result.granted) router.navigate("/scan");
    else useStore.setState({ notice: "The camera is off for Fabs Bot. Paste the pairing link instead, or turn the camera on in Settings." });
  };

  const connect = () => {
    if (link.trim() && !pairing) void pair(link);
  };

  const edit = (text: string) => {
    const pasted = !pairing && text.length - link.length > 1 && typeof readPairingLink(text) !== "string";
    setLink(pasted ? "" : text);
    if (pasted) void pair(text);
  };

  const showField = () => {
    if (pasting) scroll.current?.scrollToEnd();
  };

  return (
    <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={-insets.bottom} className="flex-1 bg-background" style={{ paddingTop: insets.top }}>
      <ScrollView ref={scroll} onLayout={showField} contentContainerClassName="grow" alwaysBounceVertical={false} keyboardShouldPersistTaps="handled">
        <View className="grow items-center justify-center px-12">
          {!pasting && !accessibilityText && !(notice && height < SHORT_SCREEN) && <Shapes />}
          <View key={textKey}>
            <Text role="heading" className="text-center text-4xl font-semibold tracking-tight">
              Fabs Bot
            </Text>
            <Text className="mt-3 text-center text-base text-muted-foreground">Your team of bots, running on your own PC.</Text>
          </View>
        </View>
        <View key={textKey} className="gap-2 px-6 pt-4" style={{ paddingBottom: insets.bottom + 12 }}>
          {notice && (
            <Text role="alert" className="mb-2 text-center text-[15px] text-failing">
              {notice}
            </Text>
          )}
          {pasting ? (
            <>
              <Input
                value={link}
                onChangeText={edit}
                onSubmitEditing={connect}
                placeholder="Paste the pairing link"
                accessibilityLabel="Pairing link"
                testID="pairing-link"
                autoCapitalize="none"
                autoCorrect={false}
                autoFocus
                keyboardType="url"
                returnKeyType="go"
                className="h-auto min-h-12 rounded-[2rem] px-5 py-3"
              />
              <Button onPress={connect} disabled={pairing || !link.trim()} className="h-auto min-h-14 rounded-[2rem] px-6 py-3">
                <Text className="text-base">{pairing ? "Connecting…" : "Connect"}</Text>
              </Button>
              <Button variant="ghost" onPress={() => setPasting(false)} className="h-auto min-h-11 py-2">
                <Text className="text-muted-foreground">Scan the code instead</Text>
              </Button>
            </>
          ) : (
            <>
              <Button onPress={scan} disabled={pairing} className="h-auto min-h-14 rounded-[2rem] px-6 py-3">
                <Text className="text-base">{pairing ? "Connecting…" : "Connect to your PC"}</Text>
              </Button>
              <Button variant="ghost" onPress={() => setPasting(true)} className="h-auto min-h-11 py-2">
                <Text className="text-muted-foreground">Paste a link instead</Text>
              </Button>
            </>
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
