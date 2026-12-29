import { Check } from "lucide-react-native";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FLAG_LABEL } from "@/components/FlagDot";
import { Menu } from "@/components/Menu";
import { Text } from "@/components/ui/text";
import type { Flag, Row } from "@/rows";
import { useTheme } from "@/theme";

const FILTERS: Flag[] = [null, "unread", "needs"];

function countOf(rows: Row[], flag: Flag) {
  const count = rows.filter((row) => row.flag === flag).length;
  return count ? `${count} ${count === 1 ? "chat" : "chats"}` : "No chats";
}

export function FilterMenu({ rows, filter, onPick, onClose }: { rows: Row[]; filter: Flag; onPick(filter: Flag): void; onClose(): void }) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  return (
    <Menu place={{ top: insets.top, left: 22, right: 50, transformOrigin: "top right" }} onClose={onClose}>
      {FILTERS.map((flag) => (
        <Pressable
          key={flag}
          accessibilityRole="menuitem"
          accessibilityState={{ selected: flag === filter }}
          onPress={() => onPick(flag)}
          className="min-h-11 flex-row items-center gap-2 px-5 py-2 active:opacity-50"
        >
          <View className="w-4">{flag === filter && <Check size={16} strokeWidth={2.5} color={colors.foreground} />}</View>
          <View className="min-w-0 flex-1">
            <Text maxFontSizeMultiplier={2} className="text-[17px]">{flag ? FLAG_LABEL[flag] : "All chats"}</Text>
            {flag && <Text maxFontSizeMultiplier={2} className="text-[13px] text-muted-foreground">{countOf(rows, flag)}</Text>}
          </View>
        </Pressable>
      ))}
    </Menu>
  );
}
