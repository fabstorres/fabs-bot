import { useLocalSearchParams } from "expo-router";
import { ChatView } from "@/components/chat/ChatView";

export default function Chat() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <ChatView threadId={id} />;
}
