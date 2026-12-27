import { Equal } from "lucide-react-native";
import { FLAG_LABEL, FlagDot } from "@/components/FlagDot";
import { RoundButton } from "@/components/RoundButton";
import { buildRows, type Flag } from "@/rows";
import { useStore } from "@/store";

export function MenuButton({ threadId, onPress }: { threadId?: string; onPress(): void }) {
  const bots = useStore((s) => s.bots);
  const threads = useStore((s) => s.threads);
  const others = threads.filter((t) => t.id !== threadId);
  const flags = buildRows(bots, others, "").map((row) => row.flag);
  const flag: Flag = flags.includes("needs") ? "needs" : flags.includes("unread") ? "unread" : null;
  return (
    <RoundButton icon={Equal} label={flag ? `Bots and chats, ${FLAG_LABEL[flag]}` : "Bots and chats"} onPress={onPress}>
      {flag && <FlagDot flag={flag} className="absolute top-2.5 right-2.5 size-2" />}
    </RoundButton>
  );
}
