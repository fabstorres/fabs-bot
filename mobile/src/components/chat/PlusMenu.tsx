import * as ImagePicker from "expo-image-picker";
import { Camera, Folder, Image as ImageIcon, type LucideIcon } from "lucide-react-native";
import { Pressable, View } from "react-native";
import Animated, { ReduceMotion, ZoomIn, ZoomOut } from "react-native-reanimated";
import { addPhotos, draftOf, notice, useChat, type Photo } from "@/chat";
import { Glass } from "@/components/Glass";
import { Text } from "@/components/ui/text";
import { currentPairing } from "@/connection";
import { deleteCopy } from "@/files";
import { useListMoved } from "@/home";
import { cn } from "@/lib/utils";
import { PICKER, pickFiles, pickPhotos, readPhotos } from "@/photos";
import { useReduceMotion } from "@/reduce-motion";
import { useStore } from "@/store";

export const MAX_PHOTOS = 6;
const MAX_FILE_MB = 100;
const OPEN = ZoomIn.duration(180).reduceMotion(ReduceMotion.Never);
const CLOSE = ZoomOut.duration(120).reduceMotion(ReduceMotion.Never);

const roomIn = (threadId: string) => MAX_PHOTOS - draftOf(useChat.getState(), threadId).photos.length;

function add(threadId: string, same: () => boolean, copies: string[], photos: Photo[], leftOut: string) {
  const added = same() ? photos.slice(0, roomIn(threadId)) : [];
  for (const uri of copies) if (!added.some((p) => p.uri === uri)) deleteCopy(uri);
  if (!same()) return;
  const reasons = [leftOut, added.length < photos.length && `You can send ${MAX_PHOTOS} photos and files at a time.`].filter(Boolean);
  addPhotos(threadId, added, reasons.length ? `Not everything was added. ${reasons.join(" ")}` : "");
}

function toPhotos(threadId: string, same: () => boolean, assets: ImagePicker.ImagePickerAsset[]) {
  const photos = readPhotos(assets);
  add(threadId, same, assets.map((a) => a.uri), photos, photos.length < assets.length ? "Bots can't read that photo's format. Try another one." : "");
}

async function choosePhotos(threadId: string, same: () => boolean) {
  try {
    const result = await pickPhotos(roomIn(threadId));
    if (!result.canceled) toPhotos(threadId, same, result.assets);
  } catch {
    if (same()) notice(threadId, "Couldn't open your photos. Try again.");
  }
}

async function takePhoto(threadId: string, same: () => boolean) {
  try {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!same() || roomIn(threadId) <= 0) return;
    if (!permission.granted) return notice(threadId, "The camera is off for Fabs Bot. Turn it on in Settings to take photos.");
    const result = await ImagePicker.launchCameraAsync(PICKER);
    if (!result.canceled) toPhotos(threadId, same, result.assets);
  } catch {
    if (same()) notice(threadId, "Couldn't take a photo. Try again.");
  }
}

async function chooseFiles(threadId: string, same: () => boolean) {
  try {
    const files = await pickFiles();
    if (!files.length) return;
    const small = files.filter((f) => f.size <= MAX_FILE_MB * 1024 * 1024);
    add(threadId, same, files.map((f) => f.photo.uri), small.map((f) => f.photo), small.length < files.length ? `Files over ${MAX_FILE_MB} MB can't be sent.` : "");
  } catch {
    if (same()) notice(threadId, "Couldn't open your files. Try again.");
  }
}

type Choose = (threadId: string, same: () => boolean) => Promise<void>;

const OPTIONS: { label: string; icon: LucideIcon; circle: string; choose: Choose }[] = [
  { label: "Choose photo", icon: ImageIcon, circle: "bg-green-600", choose: choosePhotos },
  { label: "Take photo", icon: Camera, circle: "bg-neutral-500", choose: takePhoto },
  { label: "Choose file", icon: Folder, circle: "bg-blue-500", choose: chooseFiles },
];

export function PlusMenu({ threadId, bottom, onClose }: { threadId: string; bottom: number; onClose(): void }) {
  useListMoved(onClose);
  const animated = useReduceMotion() === false;
  const pick = (choose: Choose) => {
    onClose();
    const paired = currentPairing();
    const same = () => paired() && useStore.getState().threads.some((t) => t.id === threadId);
    if (same() && roomIn(threadId) > 0) void choose(threadId, same);
  };
  return (
    <View accessibilityViewIsModal onAccessibilityEscape={onClose} className="absolute inset-0">
      <Pressable accessibilityRole="button" accessibilityLabel="Close menu" onPressIn={onClose} onPress={onClose} className="absolute inset-0" />
      <Animated.View entering={animated ? OPEN : undefined} exiting={animated ? CLOSE : undefined} className="absolute left-5" style={{ bottom, transformOrigin: "bottom left" }}>
        <Glass accessibilityRole="menu" className="min-w-[275px] rounded-[32px] py-2">
          {OPTIONS.map(({ label, icon: Icon, circle, choose }) => (
            <Pressable key={label} accessibilityRole="button" onPress={() => pick(choose)} className="min-h-[52px] flex-row items-center gap-3.5 px-4 active:opacity-50">
              <View className={cn("size-[34px] items-center justify-center rounded-full", circle)}>
                <Icon size={18} strokeWidth={2.25} color="#ffffff" />
              </View>
              <Text maxFontSizeMultiplier={2} className="text-[17px]">
                {label}
              </Text>
            </Pressable>
          ))}
        </Glass>
      </Animated.View>
    </View>
  );
}
