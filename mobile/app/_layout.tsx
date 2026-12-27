import "../global.css";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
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
      <StatusBar style={theme.dark ? "light" : "dark"} />
      {phase !== "starting" && (
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.colors.background, ...relayout } }}>
          <Stack.Protected guard={phase === "paired"} redirectTo="connect">
            <Stack.Screen name="index" />
            <Stack.Screen name="chat/[id]" />
            <Stack.Screen name="new-bot" />
            <Stack.Screen name="pc" options={{ presentation: "formSheet", sheetAllowedDetents: "fitToContents", sheetGrabberVisible: true }} />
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
