import { router } from "expo-router";
import { ChevronLeft, type LucideIcon } from "lucide-react-native";
import type { ReactNode } from "react";
import { RefreshControl, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { RoundButton } from "@/components/RoundButton";
import { Text } from "@/components/ui/text";
import { useTheme } from "@/theme";

export const goBack = () => (router.canGoBack() ? router.back() : router.replace("/"));

const SHEET_TOP = 16;

type Props = { title?: string; sheet?: boolean; icon?: LucideIcon; label?: string; action?: ReactNode; refreshing?: boolean; onRefresh?(): void; children: ReactNode };

export function Page({ title, sheet, icon = ChevronLeft, label = "Back", action, refreshing = false, onRefresh, children }: Props) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  return (
    <View className="flex-1 bg-sheet" style={{ paddingTop: sheet ? SHEET_TOP : insets.top }}>
      <View className="min-h-14 flex-row items-center gap-3 px-4 pb-1.5">
        <RoundButton icon={icon} label={label} onPress={goBack} />
        <Text role="heading" numberOfLines={1} maxFontSizeMultiplier={1.6} className="flex-1 text-center text-[17px] font-semibold">
          {title}
        </Text>
        {action ?? <View className="w-11" />}
      </View>
      <ScrollView
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        refreshControl={onRefresh && <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors["muted-foreground"]} />}
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      >
        <View className="gap-7 px-4 pt-3">{children}</View>
      </ScrollView>
    </View>
  );
}

export function Gone({ what }: { what: "bot" | "chat" }) {
  return (
    <Page>
      <Text role="alert" className="pt-24 text-center text-muted-foreground">
        This {what} was deleted on your PC.
      </Text>
    </Page>
  );
}
