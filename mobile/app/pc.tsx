import { router } from "expo-router";
import { Monitor } from "lucide-react-native";
import { Alert, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { disconnect } from "@/connection";
import { busyCount, useStore } from "@/store";
import { useTheme } from "@/theme";
import { cn } from "@/lib/utils";

function useStatus() {
  const connection = useStore((s) => s.connection);
  const offlineShown = useStore((s) => s.offlineShown);
  const busy = useStore(busyCount);
  if (connection === "connected") return busy ? `Connected, ${busy} bot${busy > 1 ? "s" : ""} working` : "Connected, all quiet";
  if (connection === "offline") return "This iPhone is offline";
  return offlineShown ? "Can't reach this PC" : "Connecting…";
}

export default function Pc() {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const hostname = useStore((s) => s.hostname) ?? "Your PC";
  const connected = useStore((s) => s.connection === "connected");
  const status = useStatus();

  const confirm = () =>
    Alert.alert(`Disconnect from ${hostname}?`, "To connect again, scan a new pairing code from the PC.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Disconnect",
        style: "destructive",
        onPress: () => {
          router.back();
          void disconnect();
        },
      },
    ]);

  return (
    <View className="gap-6 bg-background px-6 pt-10" style={{ paddingBottom: insets.bottom + 16 }}>
      <View className="items-center gap-2">
        <View className="mb-1 size-16 items-center justify-center rounded-full bg-secondary">
          <Monitor size={28} color={colors.foreground} />
        </View>
        <Text role="heading" numberOfLines={1} className="text-xl font-semibold">
          {hostname}
        </Text>
        <View className="flex-row items-center gap-1.5">
          <View className={cn("size-2 rounded-full", connected ? "bg-working" : "bg-muted-foreground")} />
          <Text className="text-sm text-muted-foreground">{status}</Text>
        </View>
      </View>
      <Text className="text-center text-sm text-muted-foreground">This iPhone uses the bots on this PC over Tailscale. Disconnect it to pair with a different PC.</Text>
      <Button variant="secondary" onPress={confirm} className="h-12 rounded-full">
        <Text className="text-base text-destructive">Disconnect this iPhone</Text>
      </Button>
    </View>
  );
}
