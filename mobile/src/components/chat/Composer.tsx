import * as ImagePicker from "expo-image-picker";
import { ArrowUp, Plus, RefreshCw, Square, WifiOff, X } from "lucide-react-native";
import type { RefObject } from "react";
import { ActionSheetIOS, ActivityIndicator, Image, Pressable, ScrollView, TextInput, type TextInputInstance, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Thread } from "../../../../shared/types";
import { addPhotos, draftOf, isSending, loadNewest, notice, removePhoto, setText, stop, useChat, useReady, windowOf, type Card, type Photo } from "@/chat";
import { RoundButton } from "@/components/RoundButton";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { currentPairing, reconnect } from "@/connection";
import { cn } from "@/lib/utils";
import { useStore } from "@/store";
import { useTheme } from "@/theme";

const PICKER: ImagePicker.ImagePickerOptions = {
  mediaTypes: ["images"],
  quality: 0.8,
  exif: false,
  preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
};
const READABLE = /^image\/(jpeg|png|gif|webp)$/;
const EXTENSION: Record<string, string> = { "image/jpeg": ".jpg", "image/png": ".png", "image/gif": ".gif", "image/webp": ".webp" };
const MAX_PHOTOS = 6;

function toPhotos(threadId: string, assets: ImagePicker.ImagePickerAsset[]) {
  const readable = assets.filter((a) => READABLE.test(a.mimeType ?? ""));
  const photos: Photo[] = readable.map((a, i) => {
    const type = a.mimeType!;
    const base = (a.fileName ?? `photo-${Date.now()}-${i}`).replace(/\.[^.]*$/, "");
    return { key: `${a.uri}#${i}`, uri: a.uri, name: `${base}${EXTENSION[type]}`, type, width: a.width, height: a.height };
  });
  addPhotos(threadId, photos);
  if (readable.length < assets.length) notice(threadId, "A photo was left out because bots can't read its format. Try another one.");
}

async function choosePhotos(threadId: string, room: number, same: () => boolean) {
  try {
    const result = await ImagePicker.launchImageLibraryAsync({ ...PICKER, allowsMultipleSelection: true, selectionLimit: room, orderedSelection: true });
    if (same() && !result.canceled) toPhotos(threadId, result.assets.slice(0, room));
  } catch {
    if (same()) notice(threadId, "Couldn't open your photos. Try again.");
  }
}

async function takePhoto(threadId: string, same: () => boolean) {
  try {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!same()) return;
    if (!permission.granted) return notice(threadId, "The camera is off for Fabs Bot. Turn it on in Settings to take photos.");
    const result = await ImagePicker.launchCameraAsync(PICKER);
    if (same() && !result.canceled) toPhotos(threadId, result.assets);
  } catch {
    if (same()) notice(threadId, "Couldn't take a photo. Try again.");
  }
}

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
      <Image source={{ uri: photo.uri }} accessible accessibilityLabel={photo.name} className="size-16 rounded-xl border border-border bg-muted" />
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

export function Composer({ thread, name, card, working, input, onSend }: { thread: Thread; name: string; card: Card | null; working: boolean; input: RefObject<TextInputInstance | null>; onSend(): void }) {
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
  const room = MAX_PHOTOS - draft.photos.length;

  const pick = () => {
    if (room <= 0) return;
    const same = currentPairing();
    ActionSheetIOS.showActionSheetWithOptions({ options: ["Take Photo", "Choose from Library", "Cancel"], cancelButtonIndex: 2 }, (choice) => {
      if (!same()) return;
      if (choice === 0) void takePhoto(thread.id, same);
      if (choice === 1) void choosePhotos(thread.id, room, same);
    });
  };

  return (
    <View className="gap-2 bg-background px-3 pt-2" style={{ paddingBottom: insets.bottom + 8 }}>
      {offlineShown ? <OfflineNote showing={showing} /> : refreshFailed && <RefreshNote threadId={thread.id} showing={showing} />}
      {problem && (
        <Text role="alert" className="px-2 text-sm text-failing">
          {problem}
        </Text>
      )}
      {draft.photos.length > 0 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} className="grow-0" contentContainerClassName="gap-3 px-1 pt-2">
          {draft.photos.map((photo) => (
            <Thumbnail key={photo.key} threadId={thread.id} photo={photo} />
          ))}
        </ScrollView>
      )}
      <View className="flex-row items-end gap-2">
        <RoundButton icon={Plus} label="Add photos" onPress={pick} disabled={room <= 0} />
        <View className="min-h-11 flex-1 flex-row items-end rounded-[22px] border border-border bg-secondary pr-1.5 pl-4">
          <TextInput
            key={fontScale}
            ref={input}
            multiline
            value={draft.text}
            onChangeText={(text) => setText(thread.id, text)}
            placeholder={card ? "Type your answer" : `Ask ${name}`}
            placeholderTextColor={colors["muted-foreground"]}
            accessibilityLabel="Message"
            className="max-h-36 flex-1 py-[11px] text-[1rem] text-foreground"
          />
          <View className="mb-1.5 ml-1 size-8 items-center justify-center">
            {sending || catchingUp ? (
              <ActivityIndicator accessibilityLabel={sending ? "Sending" : "Catching up"} />
            ) : ready ? (
              <Pressable accessibilityRole="button" accessibilityLabel="Send" hitSlop={6} onPress={onSend} className="size-8 items-center justify-center rounded-full bg-primary active:opacity-80">
                <ArrowUp size={18} strokeWidth={2.6} color={colors["primary-foreground"]} />
              </Pressable>
            ) : working ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Stop"
                accessibilityState={{ disabled: !current }}
                disabled={!current}
                hitSlop={6}
                onPress={() => void stop(thread.id)}
                className={cn("size-8 items-center justify-center rounded-full bg-primary active:opacity-80", !current && "opacity-40")}
              >
                <Square size={12} fill={colors["primary-foreground"]} color={colors["primary-foreground"]} />
              </Pressable>
            ) : null}
          </View>
        </View>
      </View>
    </View>
  );
}
