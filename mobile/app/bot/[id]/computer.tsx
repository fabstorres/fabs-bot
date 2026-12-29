import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import type { ScreenSurface } from "../../../../shared/types";
import { DeskPage, type DeskParams } from "@/components/desk/DeskPage";
import { ScreenSection } from "@/components/desk/ScreenSection";
import { Gone } from "@/components/Page";
import { useStore } from "@/store";

type Params = DeskParams & { surface?: ScreenSurface; messageId?: string; partIndex?: string };

export default function ComputerPage() {
  const { chat, surface, messageId, partIndex } = useLocalSearchParams<Params>();
  const handOver = surface && messageId ? { surface, card: { messageId, partIndex: Number(partIndex) } } : undefined;
  const [taking, setTaking] = useState(!!handOver);
  const chatGone = useStore((s) => !!handOver && !s.threads.some((t) => t.id === chat));
  if (chatGone) return <Gone what="chat" />;
  return <DeskPage title="Computer">{(bot) => <ScreenSection bot={bot} chat={chat} handOver={handOver} takeOver={taking} onClose={() => setTaking(false)} />}</DeskPage>;
}
