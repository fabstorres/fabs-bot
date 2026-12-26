import { Children, isValidElement, type ReactNode } from "react";
import { ActivityIndicator, View } from "react-native";
import { UNREACHABLE } from "@/api";
import { Text } from "@/components/ui/text";
import type { Loaded } from "@/settings";
import { useStore } from "@/store";
import { cn } from "@/lib/utils";

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View className="gap-2">
      <Text role="heading" className="px-4 text-sm font-medium text-muted-foreground">
        {title}
      </Text>
      {children}
    </View>
  );
}

export function Group({ children }: { children: ReactNode }) {
  return (
    <View className="overflow-hidden rounded-2xl border border-border">
      {Children.toArray(children).map((child, i) => (
        <View key={isValidElement(child) ? child.key : i} className={cn(i > 0 && "border-t border-border")}>
          {child}
        </View>
      ))}
    </View>
  );
}

export function Note({ children }: { children: ReactNode }) {
  return <Text className="px-4 text-[13px] text-muted-foreground">{children}</Text>;
}

export function useUnreachable() {
  const away = useStore((s) => s.connection === "offline");
  const offlineShown = useStore((s) => s.offlineShown);
  if (away) return "This iPhone is offline.";
  return offlineShown ? UNREACHABLE : null;
}

export function LoadNote({ loaded, what }: { loaded: Loaded<unknown>; what: string }) {
  const reason = useUnreachable() ?? loaded.problem;
  if (reason) return <Note>{loaded.data ? `Couldn't refresh. ${reason} Showing the last result.` : `Couldn't load ${what}. ${reason}`}</Note>;
  return loaded.data ? null : <ActivityIndicator accessibilityLabel={`Loading ${what}`} className="py-3" />;
}
