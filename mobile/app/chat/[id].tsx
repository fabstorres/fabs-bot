import { router, useLocalSearchParams } from "expo-router";
import { ArrowDown } from "lucide-react-native";
import { useCallback, useMemo, useRef, useState } from "react";
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Pressable, type ScrollEvent, ScrollView, type TextInputInstance, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useShallow } from "zustand/react/shallow";
import type { Bot, Thread } from "../../../shared/types";
import { draftOf, loadNewest, loadOlder, outboxOf, pickCard, send, takenOf, useChat, useOpenChat, windowOf } from "@/chat";
import { ShapeCluster } from "@/components/BotShape";
import { ChatHeader, HEADER_HEIGHT } from "@/components/chat/ChatHeader";
import { Composer } from "@/components/chat/Composer";
import { MessageView } from "@/components/chat/MessageView";
import { Outbox } from "@/components/chat/Outbox";
import { RoundButton } from "@/components/RoundButton";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useHourCycle } from "@/hour-cycle";
import { threadTitle } from "@/rows";
import { useStore } from "@/store";
import { buildItems, draftCard, type Item } from "@/thread";

const AWAY_PX = 320;
const AT_NEWEST_PX = 40;

function Hello({ members, title }: { members: Bot[]; title: string }) {
  const solo = members.length === 1 ? members[0] : undefined;
  return (
    <ScrollView contentContainerClassName="grow items-center justify-center gap-2 px-10 py-4" alwaysBounceVertical={false}>
      <ShapeCluster bots={members} size={96} />
      <Text role="heading" className="mt-3 text-center text-xl font-semibold">
        {solo?.name ?? title}
      </Text>
      {solo && <Text className="text-center text-muted-foreground">{solo.role || "Ready when you are."}</Text>}
    </ScrollView>
  );
}

function Top({ thread, members }: { thread: Thread; members: Bot[] }) {
  const older = useChat((s) => s.older[thread.id]);
  const start = useChat((s) => windowOf(s, thread.id).start);
  if (older === "loading") return <ActivityIndicator className="py-4" />;
  if (older === "failed")
    return (
      <Pressable accessibilityRole="button" onPress={() => void loadOlder(thread.id)} className="py-4">
        <Text className="text-center text-sm text-muted-foreground">Couldn't load earlier messages. Tap to try again.</Text>
      </Pressable>
    );
  if (start && thread.kind === "backchannel")
    return <Text className="px-8 py-3 text-center text-[13px] text-muted-foreground">Private channel between {members.map((m) => m.name).join(" and ")}. You can read along or step in.</Text>;
  return null;
}

function Gone({ what }: { what: "bot" | "chat" }) {
  const insets = useSafeAreaInsets();
  return (
    <View className="flex-1 bg-background px-4" style={{ paddingTop: insets.top + 4 }}>
      <View className="flex-row">
        <Button variant="ghost" onPress={() => router.back()} className="min-h-11 rounded-full px-3">
          <Text>Back to chats</Text>
        </Button>
      </View>
      <View className="flex-1 items-center justify-center px-6">
        <Text role="alert" className="text-center text-base text-muted-foreground">
          This {what} was deleted on your PC.
        </Text>
      </View>
    </View>
  );
}

function Conversation({ thread }: { thread: Thread }) {
  const insets = useSafeAreaInsets();
  const hourCycle = useHourCycle();
  const bots = useStore((s) => s.bots);
  const chat = useChat((s) => windowOf(s, thread.id));
  const loadFailed = useChat((s) => !!s.loadFailed[thread.id]);
  const offlineShown = useStore((s) => s.offlineShown);
  const draft = useChat((s) => draftOf(s, thread.id));
  const outbox = useChat((s) => outboxOf(s, thread.id));
  const taken = useChat(useShallow((s) => takenOf(s, thread.id)));
  const [away, setAway] = useState(false);
  const list = useRef<FlatList<Item>>(null);
  const input = useRef<TextInputInstance>(null);
  const following = useRef(true);
  const dragging = useRef(false);
  const fromStart = useRef<number | null>(null);

  const members = thread.memberIds.map((id) => bots.find((b) => b.id === id)).filter((b): b is Bot => !!b);
  const multi = thread.kind !== "direct";
  const title = threadTitle(thread, bots);
  const name = members.length === 1 ? members[0]!.name : thread.kind === "backchannel" ? "both bots" : "the group";
  const items = useMemo(() => buildItems(chat.messages, multi, hourCycle), [chat.messages, multi, hourCycle]);
  const card = draftCard(chat.messages, draft, taken);
  const working = chat.messages.some((m) => m.status === "streaming" || m.parts.some((p) => p.type === "limit" && p.auto && !p.ended));

  const onSomethingElse = useCallback(
    (messageId: string, partIndex: number) => {
      pickCard(thread.id, { messageId, partIndex });
      input.current?.focus();
    },
    [thread.id],
  );

  const toNewest = () => {
    following.current = true;
    list.current?.scrollToOffset({ offset: 0, animated: true });
  };

  const onRest = ({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }: ScrollEvent) => {
    if (dragging.current) return;
    const { y } = contentOffset;
    if (y <= 0) following.current = true;
    const distance = contentSize.height - y;
    const nearStart = chat.start && y > AT_NEWEST_PX && distance - layoutMeasurement.height < AWAY_PX;
    fromStart.current = nearStart ? distance : null;
  };

  const keepPlace = (height: number) => {
    if (following.current) toNewest();
    else if (chat.start && fromStart.current !== null) list.current?.scrollToOffset({ offset: height - fromStart.current, animated: false });
  };

  const onSend = () => {
    if (!send(thread.id)) return;
    input.current?.clear();
    toNewest();
  };

  const body = !chat.loaded ? (
    <View className="flex-1 items-center justify-center gap-3" style={{ paddingTop: insets.top + HEADER_HEIGHT }}>
      {offlineShown ? null : loadFailed ? (
        <>
          <Text className="text-center text-muted-foreground">Couldn't load this chat.</Text>
          <Button variant="secondary" onPress={() => void loadNewest(thread.id)} className="rounded-full">
            <Text>Try again</Text>
          </Button>
        </>
      ) : (
        <ActivityIndicator />
      )}
    </View>
  ) : items.length === 0 && chat.start && !outbox.length ? (
    <View className="flex-1" style={{ paddingTop: insets.top + HEADER_HEIGHT }}>
      <Hello members={members} title={title} />
    </View>
  ) : (
    <FlatList
      ref={list}
      inverted
      data={items}
      keyExtractor={(item) => item.message.id}
      renderItem={({ item }) => <MessageView item={item} onSomethingElse={onSomethingElse} />}
      onEndReached={() => void loadOlder(thread.id)}
      onEndReachedThreshold={0.6}
      ListHeaderComponent={<Outbox threadId={thread.id} />}
      ListFooterComponent={<Top thread={thread} members={members} />}
      maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: AT_NEWEST_PX }}
      contentContainerStyle={{ paddingTop: 8, paddingBottom: insets.top + HEADER_HEIGHT + 8 }}
      keyboardDismissMode="interactive"
      keyboardShouldPersistTaps="handled"
      onContentSizeChange={(_, height) => keepPlace(height)}
      onScrollToTop={toNewest}
      onScrollBeginDrag={() => {
        dragging.current = true;
        following.current = false;
        fromStart.current = null;
      }}
      onScrollEndDrag={(e) => {
        dragging.current = false;
        onRest(e);
      }}
      onMomentumScrollBegin={() => {
        fromStart.current = null;
      }}
      onMomentumScrollEnd={onRest}
      onScroll={(e) => {
        const { y } = e.nativeEvent.contentOffset;
        if (y > AWAY_PX && !away) following.current = false;
        setAway(y > AWAY_PX);
      }}
      scrollEventThrottle={100}
    />
  );

  return (
    <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={-insets.bottom} className="flex-1 bg-background">
      <View className="flex-1">
        {body}
        {away && (
          <View className="absolute right-4 bottom-3">
            <RoundButton icon={ArrowDown} label="Newest messages" onPress={toNewest} />
          </View>
        )}
        <ChatHeader threadId={thread.id} title={title} members={members} desk={thread.kind !== "backchannel" && members.length > 0} />
      </View>
      <Composer thread={thread} name={name} card={card} working={working} input={input} onSend={onSend} />
    </KeyboardAvoidingView>
  );
}

export default function Chat() {
  const { id } = useLocalSearchParams<{ id: string }>();
  useOpenChat(id);
  const thread = useStore((s) => s.threads.find((t) => t.id === id));
  const botGone = useStore((s) => thread?.kind === "direct" && !s.bots.some((b) => thread.memberIds.includes(b.id)));
  if (!thread) return <Gone what="chat" />;
  return botGone ? <Gone what="bot" /> : <Conversation thread={thread} />;
}
