import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from "expo-glass-effect";
import { cssInterop } from "nativewind";
import { View, type ViewProps } from "react-native";
import { cn } from "@/lib/utils";
import { useTheme } from "@/theme";

cssInterop(GlassView, { className: "style" });

const LIQUID = isLiquidGlassAvailable() && isGlassEffectAPIAvailable();

export function Glass({ className, interactive, ...props }: ViewProps & { interactive?: boolean }) {
  const { dark } = useTheme();
  if (!LIQUID) return <View className={cn("border border-border bg-background dark:bg-secondary", interactive && "group-active:bg-accent", className)} {...props} />;
  return <GlassView isInteractive={interactive} colorScheme={dark ? "dark" : "light"} className={className} {...props} />;
}
