import type { LucideIcon } from "lucide-react-native";
import type { ReactNode } from "react";
import { Pressable } from "react-native";
import { useTheme } from "@/theme";

export function RoundButton({ icon: Icon, label, onPress, children }: { icon: LucideIcon; label: string; onPress(): void; children?: ReactNode }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={6}
      className="size-11 items-center justify-center rounded-full border border-border bg-background active:bg-accent"
    >
      <Icon size={20} color={colors.foreground} strokeWidth={2} />
      {children}
    </Pressable>
  );
}
