import { useWindowDimensions } from "react-native";

const LARGEST_TEXT_BEFORE_ACCESSIBILITY = 1.5;

export function useAccessibilityText() {
  return useWindowDimensions().fontScale > LARGEST_TEXT_BEFORE_ACCESSIBILITY;
}

export function useRelayoutOnTextSize() {
  return { minHeight: useWindowDimensions().fontScale };
}
