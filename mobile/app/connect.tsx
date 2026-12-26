import { useCameraPermissions } from "expo-camera";
import { router } from "expo-router";
import { useRef, useState } from "react";
import { KeyboardAvoidingView, ScrollView, type ScrollViewInstance, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { COLORS, SHAPES } from "../../shared/templates";
import { BotShape } from "@/components/BotShape";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { pair } from "@/connection";
import { readPairingLink } from "@/pairing";
import { useStore } from "@/store";
import { useAccessibilityText } from "@/text-size";

const SPOTS = [
  { left: "62%", top: "16%", size: 54, rotate: 12 },
  { left: "14%", top: "8%", size: 72, rotate: -8 },
  { left: "-10%", top: "46%", size: 86, rotate: 18 },
  { left: "90%", top: "54%", size: 64, rotate: -14 },
  { left: "8%", top: "80%", size: 58, rotate: -6 },
  { left: "-4%", top: "26%", size: 50, rotate: -12 },
  { left: "76%", top: "78%", size: 52, rotate: -10 },
  { left: "40%", top: "88%", size: 60, rotate: 8 },
  { left: "86%", top: "28%", size: 56, rotate: 14 },
  { left: "44%", top: "2%", size: 40, rotate: -4 },
] as const;

function Shapes() {
  return (
    <View pointerEvents="none" className="absolute inset-0">
      {SPOTS.map((spot, i) => (
        <View key={i} style={{ position: "absolute", left: spot.left, top: spot.top, transform: [{ rotate: `${spot.rotate}deg` }] }}>
          <BotShape shape={SHAPES[i]!} color={COLORS[i]!} size={spot.size} />
        </View>
      ))}
    </View>
  );
}

export default function Connect() {
  const insets = useSafeAreaInsets();
  const accessibilityText = useAccessibilityText();
  const scroll = useRef<ScrollViewInstance>(null);
  const notice = useStore((s) => s.notice);
  const pairing = useStore((s) => s.pairing);
  const [pasting, setPasting] = useState(false);
  const [link, setLink] = useState("");
  const [permission, requestPermission] = useCameraPermissions();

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
          {!pasting && !accessibilityText && <Shapes />}
          <Text role="heading" className="text-center text-4xl font-semibold tracking-tight">
            Fabs Bot
          </Text>
          <Text className="mt-3 text-center text-base text-muted-foreground">Your team of bots, running on your own PC.</Text>
        </View>
        <View className="gap-2 px-6 pt-4" style={{ paddingBottom: insets.bottom + 12 }}>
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
