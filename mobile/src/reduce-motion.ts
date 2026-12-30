import { AccessibilityInfo } from "react-native";
import { create } from "zustand";

export const useReduceMotion = create<boolean | null>(() => null);

void AccessibilityInfo.isReduceMotionEnabled().then(
  (on) => {
    if (useReduceMotion.getState() === null) useReduceMotion.setState(on);
  },
  () => undefined,
);
AccessibilityInfo.addEventListener("reduceMotionChanged", (on) => useReduceMotion.setState(on));
