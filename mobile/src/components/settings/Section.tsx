import { ChevronRight, type LucideIcon } from "lucide-react-native";
import { Children, isValidElement, type ReactNode } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";
import { Text } from "@/components/ui/text";
import { unreachable, type Loaded } from "@/loading";
import { useStore } from "@/store";
import { useTheme } from "@/theme";

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View className="gap-2">
      <Text role="heading" className="px-4 text-[15px] text-muted-foreground">
        {title}
      </Text>
      {children}
    </View>
  );
}

export function Group({ children }: { children: ReactNode }) {
  return (
    <View className="overflow-hidden rounded-[20px] bg-card">
      {Children.toArray(children).map((child, i) => (
        <View key={isValidElement(child) ? child.key : i}>
          {i > 0 && <View className="ml-4 h-px bg-foreground/10" />}
          {child}
        </View>
      ))}
    </View>
  );
}

export function LinkRow({ icon: Icon, label, value, disabled, onPress }: { icon?: LucideIcon; label: string; value?: string; disabled?: boolean; onPress(): void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={value ? `${label}, ${value}` : label}
      disabled={disabled}
      onPress={onPress}
      className="min-h-[52px] flex-row items-center gap-4 px-4 py-2.5 active:bg-foreground/5"
    >
      {Icon && <Icon size={20} color={colors["muted-foreground"]} />}
      <View className="min-w-0 flex-1 flex-row flex-wrap justify-between gap-x-3">
        <Text className="text-[17px]">{label}</Text>
        {value && <Text className="text-[17px] text-muted-foreground">{value}</Text>}
      </View>
      <ChevronRight size={18} color={colors["muted-foreground"]} />
    </Pressable>
  );
}

export function Note({ children }: { children: ReactNode }) {
  return <Text className="px-4 text-[13px] text-muted-foreground">{children}</Text>;
}

export const useUnreachable = () => useStore(unreachable);

export function LoadNote({ loaded, what }: { loaded: Loaded<unknown>; what: string }) {
  const reason = useUnreachable() ?? loaded.problem;
  if (reason) return <Note>{loaded.data ? `Couldn't refresh. ${reason} Showing the last result.` : `Couldn't load ${what}. ${reason}`}</Note>;
  return loaded.data ? null : <ActivityIndicator accessibilityLabel={`Loading ${what}`} className="py-3" />;
}
