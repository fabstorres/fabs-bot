import Constants from "expo-constants";
import { Monitor } from "lucide-react-native";
import { Alert, Pressable, View } from "react-native";
import { Group, Note, Section } from "@/components/settings/Section";
import { Text } from "@/components/ui/text";
import { currentPairing, disconnect } from "@/connection";
import { busyCount, useStore } from "@/store";
import { useTheme } from "@/theme";
import { cn } from "@/lib/utils";

function appVersion() {
  const app = Constants.expoConfig;
  const build = app?.ios?.buildNumber;
  return build ? `${app?.version} (${build})` : app?.version;
}

function VersionRow({ label, version }: { label: string; version: string }) {
  return (
    <View accessible className="flex-row flex-wrap justify-between gap-x-3 px-4 py-3">
      <Text className="text-base">{label}</Text>
      <Text className="text-base text-muted-foreground">{version}</Text>
    </View>
  );
}

function useStatus() {
  const connection = useStore((s) => s.connection);
  const offlineShown = useStore((s) => s.offlineShown);
  const busy = useStore(busyCount);
  if (connection === "connected") return busy ? `Connected, ${busy} bot${busy > 1 ? "s" : ""} working` : "Connected, all quiet";
  if (connection === "offline") return "This iPhone is offline";
  return offlineShown ? "Can't reach this PC" : "Connecting…";
}

export function PcSection() {
  const { colors } = useTheme();
  const hostname = useStore((s) => s.hostname) ?? "Your PC";
  const version = useStore((s) => s.version);
  const connected = useStore((s) => s.connection === "connected");
  const status = useStatus();

  const leave = async (same: () => boolean) => {
    if (!same() || (await disconnect())) return;
    Alert.alert("Couldn't disconnect", `This iPhone couldn't delete its saved connection and is still paired with ${hostname}. Try again.`, [
      { text: "Cancel", style: "cancel" },
      { text: "Try Again", onPress: () => void leave(same) },
    ]);
  };

  const confirm = () => {
    const same = currentPairing();
    Alert.alert(`Disconnect from ${hostname}?`, "To connect again, scan a new pairing code from the PC.", [
      { text: "Cancel", style: "cancel" },
      { text: "Disconnect", style: "destructive", onPress: () => void leave(same) },
    ]);
  };

  return (
    <Section title="PC">
      <Group>
        <View className="flex-row items-center gap-3 px-4 py-3">
          <View className="size-11 items-center justify-center rounded-full bg-secondary">
            <Monitor size={20} color={colors.foreground} />
          </View>
          <View className="min-w-0 flex-1">
            <Text numberOfLines={2} className="text-base font-semibold">
              {hostname}
            </Text>
            <View className="flex-row items-center gap-1.5">
              <View className={cn("size-2 rounded-full", connected ? "bg-working" : "bg-muted-foreground")} />
              <Text className="shrink text-sm text-muted-foreground">{status}</Text>
            </View>
          </View>
        </View>
        {version && <VersionRow label="Fabs Bot version" version={version} />}
        <VersionRow label="App version" version={appVersion() ?? "Unknown"} />
        <Pressable accessibilityRole="button" onPress={confirm} className="px-4 py-3 active:bg-foreground/5">
          <Text className="text-base text-destructive">Disconnect this iPhone</Text>
        </Pressable>
      </Group>
      <Note>This iPhone uses the bots on this PC over Tailscale. Disconnect it to pair with a different PC.</Note>
    </Section>
  );
}
