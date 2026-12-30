import { ArrowUp, File as FileIcon, Plus, RefreshCw, Square, WifiOff, X } from "lucide-react-native";
import type { RefObject } from "react";
import { ActivityIndicator, Image, Pressable, ScrollView, TextInput, type TextInputInstance, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Thread } from "../../../../shared/types";
import { draftOf, isSending, loadNewest, removePhoto, setText, stop, useChat, useReady, windowOf, type Card, type Photo } from "@/chat";
import { Glass } from "@/components/Glass";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { reconnect } from "@/connection";
import { cn } from "@/lib/utils";
import { isPhoto } from "@/photos";
import { useStore } from "@/store";
import { useTheme } from "@/theme";
import { MAX_PHOTOS } from "./PlusMenu";

export const bottomGap = (inset: number) => Math.max(inset, 12);

function OfflineNote({ showing }: { showing: string | null }) {
  const { colors } = useTheme();
  const away = useStore((s) => s.connection === "offline");
  const hostname = useStore((s) => s.hostname) ?? "your PC";
  return (
    <View accessibilityRole="alert" className="flex-row items-center gap-3 rounded-2xl bg-secondary py-2 pr-1 pl-4">
      <WifiOff size={18} color={colors["muted-foreground"]} />
      <View className="min-w-0 flex-1">
        <Text className="text-sm font-medium">{away ? "This iPhone is offline" : `Can't reach ${hostname}`}</Text>
        {showing && <Text className="text-xs text-muted-foreground">{showing}</Text>}
      </View>
      <Button variant="ghost" size="sm" onPress={reconnect}>
        <Text>Retry</Text>
      </Button>
    </View>
  );
}

function RefreshNote({ threadId, showing }: { threadId: string; showing: string | null }) {
  const { colors } = useTheme();
  return (
    <View accessibilityRole="alert" className="flex-row items-center gap-3 rounded-2xl bg-secondary py-2 pr-1 pl-4">
      <RefreshCw size={18} color={colors["muted-foreground"]} />
      <View className="min-w-0 flex-1">
        <Text className="text-sm font-medium">Couldn't refresh this chat</Text>
        {showing && <Text className="text-xs text-muted-foreground">{showing}</Text>}
      </View>
      <Button variant="ghost" size="sm" onPress={() => void loadNewest(threadId)}>
        <Text>Try again</Text>
      </Button>
    </View>
  );
}

function Thumbnail({ threadId, photo }: { threadId: string; photo: Photo }) {
  const { colors } = useTheme();
  return (
    <View className="size-16">
      {isPhoto(photo) ? (
        <Image source={{ uri: photo.uri }} accessible accessibilityLabel={photo.name} className="size-16 rounded-xl border border-border bg-muted" />
      ) : (
        <View accessible accessibilityLabel={photo.name} className="size-16 items-center justify-center gap-1 rounded-xl border border-border bg-muted px-1">
          <FileIcon size={20} color={colors["muted-foreground"]} />
          <Text numberOfLines={1} ellipsizeMode="middle" maxFontSizeMultiplier={1.2} className="text-[11px] text-muted-foreground">
            {photo.name}
          </Text>
        </View>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Remove ${photo.name}`}
        hitSlop={8}
        onPress={() => removePhoto(threadId, photo.key)}
        className="absolute -top-1.5 -right-1.5 size-6 items-center justify-center rounded-full border border-border bg-background"
      >
        <X size={13} color={colors["muted-foreground"]} />
      </Pressable>
    </View>
  );
}

export function Composer({ thread, name, card, working, input, adding, onAdd, onSend }: { thread: Thread; name: string; card: Card | null; working: boolean; input: RefObject<TextInputInstance | null>; adding: boolean; onAdd(): void; onSend(): void }) {
  const insets = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const { colors } = useTheme();
  const draft = useChat((s) => draftOf(s, thread.id));
  const sending = useChat((s) => isSending(s, thread.id));
  const problem = useChat((s) => s.notices[thread.id]);
  const offlineShown = useStore((s) => s.offlineShown);
  const showing = useChat((s) => {
    const w = windowOf(s, thread.id);
    if (!w.loaded) return "Couldn't load this chat.";
    return w.messages.length ? "Showing the last messages." : null;
  });
  const refreshFailed = useChat((s) => {
    const w = windowOf(s, thread.id);
    return w.loaded && w.stale && !!s.loadFailed[thread.id];
  });
  const connected = useStore((s) => s.connection === "connected");
  const current = useReady(thread.id);
  const loadFailed = useChat((s) => !!s.loadFailed[thread.id]);
  const catchingUp = connected && !current && !loadFailed;
  const ready = !!draft.text.trim() || draft.photos.length > 0;
  const full = draft.photos.length >= MAX_PHOTOS;

  return (
    <View className="shrink gap-2 px-5" style={{ paddingBottom: bottomGap(insets.bottom) }}>
      {(offlineShown || refreshFailed || problem) && (
        <ScrollView keyboardShouldPersistTaps="handled" className="grow-0" contentContainerClassName="gap-2">
          {offlineShown ? <OfflineNote showing={showing} /> : refreshFailed && <RefreshNote threadId={thread.id} showing={showing} />}
          {problem && (
            <View className="rounded-2xl bg-secondary px-4 py-2">
              <Text role="alert" className="text-sm text-failing">
                {problem}
              </Text>
            </View>
          )}
        </ScrollView>
      )}
      <Glass className="rounded-[25px]">
        {draft.photos.length > 0 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} className="mx-3 mt-1 grow-0" contentContainerClassName="gap-3 pt-2 pr-2">
            {draft.photos.map((photo) => (
              <Thumbnail key={photo.key} threadId={thread.id} photo={photo} />
            ))}
          </ScrollView>
        )}
        <View className="min-h-[49px] flex-row items-end">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Add photos or files"
            accessibilityState={{ disabled: full, expanded: adding }}
            disabled={full}
            onPress={onAdd}
            className="h-[49px] w-12 items-center justify-center pl-1 active:opacity-50"
          >
            <Plus size={24} strokeWidth={1.75} color={colors[full ? "ring" : "foreground"]} />
          </Pressable>
          <TextInput
            key={fontScale}
            ref={input}
            multiline
            value={draft.text}
            onChangeText={(text) => setText(thread.id, text)}
            placeholder={card && !draft.photos.length ? "Type your answer" : `${thread.kind === "direct" ? "Ask" : "Message"} ${name}`}
            placeholderTextColor={colors["muted-foreground"]}
            accessibilityLabel="Message"
            className="max-h-36 flex-1 py-[13px] text-[17px] text-foreground"
          />
          <View className="m-2 size-[33px] items-center justify-center">
            {sending || catchingUp ? (
              <ActivityIndicator accessibilityLabel={sending ? "Sending" : "Catching up"} />
            ) : ready ? (
              <Pressable accessibilityRole="button" accessibilityLabel="Send" hitSlop={8} onPress={onSend} className="size-full items-center justify-center rounded-full bg-primary active:opacity-80">
                <ArrowUp size={18} strokeWidth={2.6} color={colors["primary-foreground"]} />
              </Pressable>
            ) : working ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Stop"
                accessibilityState={{ disabled: !current }}
                disabled={!current}
                hitSlop={8}
                onPress={() => void stop(thread.id)}
                className={cn("size-full items-center justify-center rounded-full bg-primary active:opacity-80", !current && "opacity-40")}
              >
                <Square size={12} fill={colors["primary-foreground"]} color={colors["primary-foreground"]} />
              </Pressable>
            ) : null}
          </View>
        </View>
      </Glass>
    </View>
  );
}
