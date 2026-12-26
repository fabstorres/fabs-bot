import { useWindowDimensions } from "react-native";

export function useRelayoutOnTextSize() {
  return { minHeight: useWindowDimensions().fontScale };
}
