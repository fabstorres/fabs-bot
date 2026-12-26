import { useFocusEffect } from "expo-router";
import { MonitorOff, X } from "lucide-react-native";
import { type ReactNode, useState } from "react";
import { ActivityIndicator, Image, Modal, Pressable, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ago, closedScreen, displayUrl, screenStatus, shownSurface, surfaceName } from "../../../../shared/screens";
import type { Bot, ScreenSurface } from "../../../../shared/types";
import { BotShape } from "@/components/BotShape";
import { RoundButton } from "@/components/RoundButton";
import { Note, Section, useUnreachable } from "@/components/settings/Section";
import { Text } from "@/components/ui/text";
import { createLiveScreen, type Frame, type LivePicture, type LiveScreen } from "@/live-screen";
import { useNow } from "@/now";
import { useStore } from "@/store";
import { useRelayoutOnTextSize } from "@/text-size";
import { useTheme } from "@/theme";
import { cn } from "@/lib/utils";

const RATIO = 16 / 10;
const BAR_HEIGHT = 56;

type Look = { picture?: "live" | "old"; mark?: "bot" | "missing" | "busy"; words?: string };

const useScreenState = (bot: Bot, surface: ScreenSurface) => useStore((s) => (surface === "computer" ? s.computers : s.screens)[bot.id]) ?? closedScreen(bot.id);

function useLook(bot: Bot, surface: ScreenSurface, { seenAt, live }: LivePicture): Look {
  const state = useScreenState(bot, surface);
  const chromium = useStore((s) => s.chromium);
  const unreachable = useUnreachable();
  const now = useNow(5_000);
  const open = state.status !== "closed";
  if (open && seenAt) return live ? { picture: "live" } : { picture: "old", words: `Last seen ${ago(now - seenAt)}` };
  if (unreachable) return { mark: "missing" };
  if (open) return { mark: "busy", words: surface === "computer" ? "Starting…" : displayUrl(state.url) || "Opening…" };
  if (surface === "browser" && !chromium) return { mark: "missing", words: "No Chromium browser found" };
  return { mark: "bot", words: "Nothing open" };
}

function Picture({ bot, look, frame, live }: { bot: Bot; look: Look; frame: Frame | null; live: LiveScreen }) {
  const { colors } = useTheme();
  return (
    <>
      {frame && (
        <Image
          source={{ uri: frame.uri }}
          resizeMode="contain"
          onLoad={() => live.taken(frame, true)}
          onError={() => live.taken(frame, false)}
          className={cn("absolute inset-0 size-full", look.picture === "old" && "opacity-60", !look.picture && "opacity-0")}
        />
      )}
      <View pointerEvents="none" className="absolute inset-0 items-center justify-center gap-2 p-3">
        {look.mark === "bot" && <BotShape shape={bot.shape} color={bot.color} size={36} state="waiting" />}
        {look.mark === "missing" && <MonitorOff size={24} color={colors["muted-foreground"]} />}
        {look.mark === "busy" && <ActivityIndicator />}
        {look.words && (
          <View className={cn("max-w-full", look.picture && "rounded-full bg-black/70 px-3 py-1.5")}>
            <Text numberOfLines={1} maxFontSizeMultiplier={2} className={cn("text-center text-sm", look.picture ? "text-white" : "text-muted-foreground")}>
              {look.words}
            </Text>
          </View>
        )}
      </View>
    </>
  );
}

function Enlarged({ name, look, onClose, children }: { name: string; look: Look; onClose(): void; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const { colors } = useTheme();
  const relayout = useRelayoutOnTextSize();
  const room = height - insets.top - insets.bottom - BAR_HEIGHT;
  const turned = room > width;
  const long = turned ? Math.min(room, width * RATIO) : Math.min(width, room * RATIO);
  return (
    <Modal visible animationType="fade" presentationStyle="overFullScreen" backdropColor={colors.background} onRequestClose={onClose}>
      <View className="flex-1 bg-background" style={{ paddingTop: insets.top, paddingBottom: insets.bottom, ...relayout }} onAccessibilityEscape={onClose}>
        <View className="justify-center px-4" style={{ height: BAR_HEIGHT }}>
          <RoundButton icon={X} label="Close" onPress={onClose} />
        </View>
        <View className="flex-1 items-center justify-center">
          <View
            accessible
            accessibilityRole="image"
            accessibilityLabel={[name, look.words].filter(Boolean).join(", ")}
            className="overflow-hidden rounded-lg bg-muted"
            style={{ width: long, height: long / RATIO, transform: [{ rotate: turned ? "90deg" : "0deg" }] }}
          >
            {children}
          </View>
        </View>
      </View>
    </Modal>
  );
}

function LiveTile({ bot, surface }: { bot: Bot; surface: ScreenSurface }) {
  const [live] = useState(() => createLiveScreen(bot.id, surface));
  useFocusEffect(live.watch);
  const picture = live.usePicture();
  const { frame } = picture;
  const [tapped, setTapped] = useState<Frame | null>(null);
  const status = screenStatus(useScreenState(bot, surface), useNow(5_000));
  const look = useLook(bot, surface, picture);
  const unreachable = useUnreachable();
  const name = `${bot.name}'s ${surfaceName(surface)}`;
  const canEnlarge = look.picture === "live";
  return (
    <>
      <Pressable
        accessibilityRole={canEnlarge ? "button" : "image"}
        accessibilityLabel={canEnlarge ? `Show ${name} bigger` : [name, look.words].filter(Boolean).join(", ")}
        disabled={!canEnlarge}
        onPress={() => setTapped(frame)}
        className="w-full overflow-hidden rounded-2xl border border-border bg-muted"
        style={{ aspectRatio: RATIO }}
      >
        <Picture bot={bot} look={look} frame={tapped ?? frame} live={live} />
      </Pressable>
      {unreachable && !look.picture ? (
        <Note>Couldn't load the screen. {unreachable}</Note>
      ) : (
        <Text className="px-4 text-center text-[13px] text-muted-foreground">
          {name}
          {!unreachable && (
            <>
              {" · "}
              <Text className="text-[13px] font-medium">{status}</Text>
            </>
          )}
        </Text>
      )}
      {tapped && (
        <Enlarged name={name} look={look} onClose={() => setTapped(null)}>
          <Picture bot={bot} look={look} frame={frame} live={live} />
        </Enlarged>
      )}
    </>
  );
}

export function ScreenSection({ bot }: { bot: Bot }) {
  const surface = useStore((s) => shownSurface(s.computers, bot.id));
  return (
    <Section title="Screen">
      <LiveTile key={surface} bot={bot} surface={surface} />
    </Section>
  );
}
