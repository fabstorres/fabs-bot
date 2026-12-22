import { ShieldQuestionMark } from "lucide-react-native";
import { useRef, useState } from "react";
import { View } from "react-native";
import type { MessagePart } from "../../../../shared/types";
import { ANSWERED_ELSEWHERE, decide } from "@/chat";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useStore } from "@/store";
import { useTheme } from "@/theme";
import { cn } from "@/lib/utils";

export function ApprovalCard({ part }: { part: Extract<MessagePart, { type: "approval" }> }) {
  const { colors } = useTheme();
  const connected = useStore((s) => s.connection === "connected");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const deciding = useRef(false);
  const shownProblem = part.decision && problem !== ANSWERED_ELSEWHERE ? null : problem;

  const choose = async (decision: "allow" | "deny") => {
    if (deciding.current) return;
    deciding.current = true;
    setBusy(true);
    const answer = await decide(part.requestId, decision);
    deciding.current = false;
    setProblem(answer);
    if (answer) setBusy(false);
  };

  return (
    <View className="w-full max-w-[340px] rounded-3xl border border-border bg-card p-4 shadow-sm shadow-black/5">
      <View className="flex-row items-center gap-2">
        <ShieldQuestionMark size={16} color={colors["muted-foreground"]} />
        <Text className="text-[13px] text-muted-foreground">Approval</Text>
      </View>
      <Text selectable className="mt-2 text-base font-semibold">
        Wants to use {part.tool}
      </Text>
      <View className="mt-2 rounded-2xl bg-secondary p-3">
        <Text selectable style={{ fontFamily: "Menlo" }} className="text-[13px]">
          {part.summary}
        </Text>
      </View>
      {part.decision ? (
        <Text role="status" className={cn("mt-3 text-sm font-medium", part.decision === "allow" ? "text-working" : "text-failing")}>
          {part.decision === "allow" ? "Allowed" : "Denied"}
        </Text>
      ) : (
        <View className="mt-4 flex-row items-center justify-end gap-1">
          <Button variant="ghost" disabled={busy || !connected} onPress={() => void choose("deny")} className="h-auto min-h-10 rounded-full px-4 py-2">
            <Text className="text-muted-foreground">Deny</Text>
          </Button>
          <Button disabled={busy || !connected} onPress={() => void choose("allow")} className="h-auto min-h-10 rounded-full px-5 py-2">
            <Text>Allow</Text>
          </Button>
        </View>
      )}
      {shownProblem && (
        <Text role="alert" className="mt-2 text-sm text-failing">
          {shownProblem}
        </Text>
      )}
    </View>
  );
}
