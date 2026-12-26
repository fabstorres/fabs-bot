import { WifiOff } from "lucide-react-native";
import { View } from "react-native";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { reconnect } from "@/connection";
import { useStore } from "@/store";
import { useTheme } from "@/theme";

export function OfflineNote({ showing }: { showing?: string }) {
  const { colors } = useTheme();
  const connection = useStore((s) => s.connection);
  const hostname = useStore((s) => s.hostname);
  const away = connection === "offline";
  const hint = [showing, !away && "Check that Tailscale is on."].filter(Boolean).join(" ");
  return (
    <View accessibilityRole="alert" className="mx-4 mb-2 flex-row items-center gap-3 rounded-2xl bg-secondary py-2 pr-1 pl-4">
      <WifiOff size={18} color={colors["muted-foreground"]} />
      <View className="min-w-0 flex-1">
        <Text className="text-sm font-medium">{away ? "This iPhone is offline" : `Can't reach ${hostname ?? "your PC"}`}</Text>
        {hint ? <Text className="text-xs text-muted-foreground">{hint}</Text> : null}
      </View>
      <Button variant="ghost" size="sm" onPress={reconnect}>
        <Text>Retry</Text>
      </Button>
    </View>
  );
}
