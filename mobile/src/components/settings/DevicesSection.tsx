import { useState } from "react";
import { Alert, View } from "react-native";
import type { HourCycle } from "../../../../shared/clock";
import type { Device } from "../../../../shared/types";
import { Group, LoadNote, Section } from "@/components/settings/Section";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { currentPairing } from "@/connection";
import { useHourCycle } from "@/hour-cycle";
import { formatTime } from "@/rows";
import { removeDevice, useSettings } from "@/settings";
import { useStore } from "@/store";
import { useAccessibilityText } from "@/text-size";
import { cn } from "@/lib/utils";

const formatExact = (ts: number, hourCycle: HourCycle) =>
  new Date(ts).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit", hourCycle });

function DeviceRow({ device, sharesName }: { device: Device; sharesName: boolean }) {
  const hourCycle = useHourCycle();
  const paired = sharesName ? formatExact(device.createdAt, hourCycle) : formatTime(device.createdAt, hourCycle);
  const name = sharesName ? `${device.label}, paired ${paired}` : device.label;
  const connected = useStore((s) => s.connection === "connected");
  const stacked = useAccessibilityText();
  const [removing, setRemoving] = useState(false);

  const remove = async () => {
    setRemoving(true);
    await removeDevice(device);
    setRemoving(false);
  };

  const confirm = () => {
    const same = currentPairing();
    Alert.alert(`Remove ${name}?`, "To connect again, it needs a new pairing code from the PC.", [
      { text: "Cancel", style: "cancel" },
      { text: "Remove", style: "destructive", onPress: () => void (same() && remove()) },
    ]);
  };

  return (
    <View className={cn("gap-x-3 gap-y-2 px-4 py-3", !stacked && "flex-row items-center")}>
      <View accessible className={cn("min-w-0", !stacked && "flex-1")}>
        <Text className="text-base">{device.label}</Text>
        <Text className="text-[13px] text-muted-foreground">
          Paired {paired} · last seen {formatTime(device.lastSeenAt, hourCycle)}
        </Text>
      </View>
      {device.current ? (
        <Text className="text-sm text-muted-foreground">This iPhone</Text>
      ) : (
        <Button variant="secondary" accessibilityLabel={`Remove ${name}`} disabled={removing || !connected} onPress={confirm} className="min-h-11 self-start rounded-full bg-foreground/10 px-4">
          <Text>Remove</Text>
        </Button>
      )}
    </View>
  );
}

export function DevicesSection() {
  const devices = useSettings((s) => s.devices);
  return (
    <Section title="Paired devices">
      {devices.data && (
        <Group>
          {devices.data.map((d) => (
            <DeviceRow key={d.id} device={d} sharesName={devices.data!.some((o) => o.id !== d.id && o.label === d.label)} />
          ))}
        </Group>
      )}
      <LoadNote loaded={devices} what="the paired devices" />
    </Section>
  );
}
