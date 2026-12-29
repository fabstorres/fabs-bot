import { View } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { cn } from "@/lib/utils";
import { useTheme } from "@/theme";

export function Fade({ edge, height }: { edge: "top" | "bottom"; height: number }) {
  const { colors } = useTheme();
  const top = edge === "top";
  return (
    <View pointerEvents="none" className={cn("absolute inset-x-0", top ? "top-0" : "bottom-0")} style={{ height }}>
      <Svg width="100%" height="100%">
        <Defs>
          <LinearGradient id="fade" x1="0" y1={top ? "0" : "1"} x2="0" y2={top ? "1" : "0"}>
            <Stop offset="0.3" stopColor={colors.background} stopOpacity={1} />
            <Stop offset="0.6" stopColor={colors.background} stopOpacity={0.8} />
            <Stop offset="1" stopColor={colors.background} stopOpacity={0} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#fade)" />
      </Svg>
    </View>
  );
}
