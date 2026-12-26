import { CameraView } from "expo-camera";
import { router } from "expo-router";
import { X } from "lucide-react-native";
import { useRef } from "react";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { RoundButton } from "@/components/RoundButton";
import { Text } from "@/components/ui/text";
import { pair } from "@/connection";

export default function Scan() {
  const insets = useSafeAreaInsets();
  const scanned = useRef(false);
  const onScan = ({ data }: { data: string }) => {
    if (scanned.current) return;
    scanned.current = true;
    router.back();
    void pair(data);
  };
  return (
    <View className="flex-1 bg-black">
      <CameraView style={StyleSheet.absoluteFill} facing="back" barcodeScannerSettings={{ barcodeTypes: ["qr"] }} onBarcodeScanned={onScan} />
      <View className="px-4" style={{ paddingTop: insets.top + 8 }}>
        <RoundButton icon={X} label="Close" onPress={() => router.back()} />
      </View>
      <View pointerEvents="none" className="absolute inset-x-0 bottom-0 items-center px-10" style={{ paddingBottom: insets.bottom + 32 }}>
        <Text className="text-center text-base text-white">Point the camera at the pairing code. On your PC, open Settings, then This PC, and choose Pair a device.</Text>
      </View>
    </View>
  );
}
