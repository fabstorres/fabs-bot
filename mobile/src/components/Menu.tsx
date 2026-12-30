import type { ReactNode } from "react";
import { Pressable, View, type ViewStyle } from "react-native";
import Animated, { ReduceMotion, ZoomIn, ZoomOut } from "react-native-reanimated";
import { Glass } from "@/components/Glass";
import { useListMoved } from "@/home";
import { useReduceMotion } from "@/reduce-motion";

const OPEN = ZoomIn.duration(180).reduceMotion(ReduceMotion.Never);
const CLOSE = ZoomOut.duration(120).reduceMotion(ReduceMotion.Never);

export function Menu({ place, onClose, children }: { place: ViewStyle; onClose(): void; children: ReactNode }) {
  useListMoved(onClose);
  const animated = useReduceMotion() === false;
  return (
    <View accessibilityViewIsModal onAccessibilityEscape={onClose} className="absolute inset-0">
      <Pressable accessibilityRole="button" accessibilityLabel="Close menu" onPressIn={onClose} onPress={onClose} className="absolute inset-0" />
      <Animated.View entering={animated ? OPEN : undefined} exiting={animated ? CLOSE : undefined} style={[{ position: "absolute" }, place]}>
        <Glass accessibilityRole="menu" className="rounded-[32px] py-2">
          {children}
        </Glass>
      </Animated.View>
    </View>
  );
}
