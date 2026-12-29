import type { LucideIcon } from "lucide-react-native";
import type { ReactNode } from "react";
import { Pressable } from "react-native";
import { Glass } from "@/components/Glass";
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
      className="group"
    >
      <Glass interactive className="size-11 items-center justify-center rounded-full">
        <Icon size={20} color={colors[disabled ? "ring" : "foreground"]} strokeWidth={2} />
        {children}
      </Glass>
    </Pressable>
  );
}
