import { useState } from "react";
import { ActivityIndicator, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { uploadPhoto } from "@/chat";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import type { Chooser, LiveScreen } from "@/live-screen";
import { PHOTO_TYPES, takesType, wantedTypes } from "@/photo-types";
import { pickPhotos, readPhotos } from "@/photos";

const WRONG_TYPE = "The page doesn't take that kind of picture. Choose another one.";
const GONE = "That photo is no longer on this iPhone. Choose another one.";

export function FileSheet({ screenName, chooser, live }: { screenName: string; chooser: Chooser; live: LiveScreen }) {
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const takesPhotos = PHOTO_TYPES.some((type) => takesType(chooser.accept, type));
  const files = chooser.multiple ? "files" : "a file";
  const wanted = () => live.useControl.getState().chooser === chooser;

  const upload = async () => {
    const picked = await pickPhotos(chooser.multiple ? 0 : 1);
    if (picked.canceled || !wanted()) return;
    const photos = readPhotos(picked.assets).filter((p) => takesType(chooser.accept, p.type));
    if (photos.length < picked.assets.length) return setProblem(WRONG_TYPE);
    const fileIds: string[] = [];
    for (const photo of photos) {
      const fileId = await uploadPhoto(photo, wanted, GONE);
      if (!fileId) return;
      fileIds.push(fileId);
    }
    live.choose(chooser, fileIds);
  };

  const choose = async () => {
    setBusy(true);
    setProblem(null);
    await upload().catch((e: Error) => setProblem(e.message));
    setBusy(false);
  };

  return (
    <View accessibilityViewIsModal className="absolute inset-0 justify-end bg-black/40 px-3" style={{ paddingTop: insets.top + 8, paddingBottom: insets.bottom + 8 }}>
      <View className="max-h-full gap-3 rounded-3xl bg-background p-5">
        <ScrollView className="grow-0" contentContainerClassName="gap-3" alwaysBounceVertical={false}>
          <Text role="heading" className="text-lg font-semibold">
            Choose {files}
          </Text>
          <Text className="text-muted-foreground">
            {takesPhotos
              ? `The page on ${screenName} is asking for ${files}.`
              : `The page on ${screenName} is asking for ${files} (${wantedTypes(chooser.accept).join(", ")}). The iPhone can only send photos, so do this step in Fabs Bot on your PC.`}
          </Text>
          {problem && (
            <Text role="alert" className="text-sm text-failing">
              {problem}
            </Text>
          )}
        </ScrollView>
        <View className="flex-row flex-wrap items-center justify-end gap-2">
          <Button variant="outline" size="lg" onPress={() => live.choose(chooser, [])} className="rounded-full">
            <Text>Cancel</Text>
          </Button>
          {takesPhotos && (
            <Button size="lg" disabled={busy} onPress={() => void choose()} className="rounded-full">
              {busy && <ActivityIndicator accessibilityLabel="Uploading" />}
              <Text>{chooser.multiple ? "Choose photos" : "Choose a photo"}</Text>
            </Button>
          )}
        </View>
      </View>
    </View>
  );
}
