import "../global.css";
import { Stack } from "expo-router";
import { View } from "react-native";
import { start } from "@/connection";
import { useStore } from "@/store";
import { useRelayoutOnTextSize } from "@/text-size";
import { useTheme } from "@/theme";

void start();

export default function Root() {
  const phase = useStore((s) => s.phase);
  const theme = useTheme();
  const relayout = useRelayoutOnTextSize();
  return (
    <View style={theme.vars} className="flex-1 bg-background">
      {phase !== "starting" && (
        <Stack screenOptions={{ headerShown: false, statusBarStyle: theme.dark ? "light" : "dark", contentStyle: { backgroundColor: theme.colors.background, ...relayout } }}>
          <Stack.Protected guard={phase === "paired"} redirectTo="connect">
            <Stack.Screen name="index" />
            <Stack.Screen name="chat/[id]" />
            <Stack.Screen name="bot/[id]/index" />
            <Stack.Screen name="bot/[id]/avatar" />
            <Stack.Screen name="bot/[id]/computer" />
            <Stack.Screen name="bot/[id]/edit" />
            <Stack.Screen name="bot/[id]/files" />
            <Stack.Screen name="bot/[id]/routines" />
            <Stack.Screen name="group/[id]" />
            <Stack.Screen name="new-bot" />
            <Stack.Screen name="settings" options={{ presentation: "modal" }} />
          </Stack.Protected>
          <Stack.Protected guard={phase === "unpaired"} redirectTo="index">
            <Stack.Screen name="connect" />
            <Stack.Screen name="scan" options={{ presentation: "fullScreenModal", statusBarStyle: "light" }} />
          </Stack.Protected>
        </Stack>
      )}
    </View>
  );
}
