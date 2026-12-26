import { router } from "expo-router";
import { ChevronLeft } from "lucide-react-native";
import { useState } from "react";
import { RefreshControl, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { RoundButton } from "@/components/RoundButton";
import { AppearanceSection } from "@/components/settings/AppearanceSection";
import { DevicesSection } from "@/components/settings/DevicesSection";
import { LimitsSection } from "@/components/settings/LimitsSection";
import { PcSection } from "@/components/settings/PcSection";
import { Note } from "@/components/settings/Section";
import { Text } from "@/components/ui/text";
import { reconnect } from "@/connection";
import { refreshSettings, useOpenSettings } from "@/settings";
import { useTheme } from "@/theme";

export default function PcAndSettings() {
  useOpenSettings();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const [refreshing, setRefreshing] = useState(false);

  const back = () => (router.canGoBack() ? router.back() : router.replace("/"));

  const refresh = async () => {
    setRefreshing(true);
    void reconnect();
    await refreshSettings();
    setRefreshing(false);
  };

  return (
    <View className="flex-1 bg-background" style={{ paddingTop: insets.top }}>
      <View className="min-h-14 flex-row items-center gap-3 px-4 py-1.5">
        <RoundButton icon={ChevronLeft} label="Back" onPress={back} />
        <Text role="heading" numberOfLines={1} maxFontSizeMultiplier={1.6} className="flex-1 text-lg font-semibold">
          PC and settings
        </Text>
      </View>
      <ScrollView
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={colors["muted-foreground"]} />}
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      >
        <View className="gap-7 px-4 pt-3">
          <PcSection />
          <AppearanceSection />
          <LimitsSection />
          <DevicesSection />
          <Note>Providers and plugins are set up in Fabs Bot on your PC, where their sign-ins happen.</Note>
        </View>
      </ScrollView>
    </View>
  );
}
