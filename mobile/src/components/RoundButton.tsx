import type { LucideIcon } from "lucide-react-native";
import type { ReactNode } from "react";
import { Pressable } from "react-native";
import { cn } from "@/lib/utils";
import { useTheme } from "@/theme";

export function RoundButton({ icon: Icon, label, onPress, disabled, children }: { icon: LucideIcon; label: string; onPress(): void; disabled?: boolean; children?: ReactNode }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={6}
      className={cn("size-11 items-center justify-center rounded-full border border-border bg-background active:bg-accent", disabled && "opacity-40")}
    >
      <Icon size={20} color={colors.foreground} strokeWidth={2} />
      {children}
    </Pressable>
  );
}
