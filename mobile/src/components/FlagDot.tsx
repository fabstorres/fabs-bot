import { View } from "react-native";
import { cn } from "@/lib/utils";
import type { Flag } from "@/rows";

export const FLAG_LABEL = { needs: "Needs you", unread: "Unread" } as const;

export function FlagDot({ flag, className }: { flag: Exclude<Flag, null>; className?: string }) {
  return <View className={cn("size-2.5 rounded-full", flag === "needs" ? "bg-waiting" : "bg-blue-500", className)} />;
}
