import { useFocusEffect } from "expo-router";
import { MonitorOff } from "lucide-react-native";
import { useState } from "react";
import { ActivityIndicator, Image, Pressable, View } from "react-native";
import { ago, displayUrl, screenStatus, shownSurface, surfaceName } from "../../../../shared/screens";
import type { Bot, ScreenSurface } from "../../../../shared/types";
import type { Card } from "@/chat";
import { BotShape } from "@/components/BotShape";
import { Note, useUnreachable } from "@/components/settings/Section";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { createLiveScreen, type Frame, type LivePicture, type LiveScreen, useScreenState } from "@/live-screen";
import { useNow } from "@/now";
import { useStore } from "@/store";
import { useTheme } from "@/theme";
import { cn } from "@/lib/utils";
import { Enlarged, RATIO } from "./Enlarged";

export type HandOver = { surface: ScreenSurface; card: Card };
type Look = { picture?: "live" | "old"; mark?: "bot" | "missing" | "busy"; words?: string };

function useLook(bot: Bot, surface: ScreenSurface, { seenAt, live }: LivePicture): Look {
  const state = useScreenState(bot.id, surface);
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

type TileProps = { bot: Bot; surface: ScreenSurface; chat?: string; card?: Card; takeOver: boolean; onClose(): void };

function LiveTile({ bot, surface, chat, card, takeOver, onClose }: TileProps) {
  const [live] = useState(() => createLiveScreen(bot.id, surface, takeOver));
  useFocusEffect(live.watch);
  const picture = live.usePicture();
  const { frame } = picture;
  const [enlarged, setEnlarged] = useState<{ tile: Frame | null } | null>(takeOver ? { tile: null } : null);
  const { mine, releasing } = live.useControl();
  const state = useScreenState(bot.id, surface);
  const elsewhere = state.controller === "user" && !mine && !releasing;
  const status = screenStatus(state, useNow(5_000));
  const look = useLook(bot, surface, picture);
  const unreachable = useUnreachable();
  const name = `${bot.name}'s ${surfaceName(surface)}`;
  const canEnlarge = look.picture === "live";
  const takeControl = () => {
    live.take();
    setEnlarged({ tile: frame });
  };
  const close = () => {
    void live.release();
    setEnlarged(null);
    onClose();
  };
  return (
    <>
      <Pressable
        accessibilityRole={canEnlarge ? "button" : "image"}
        accessibilityLabel={canEnlarge ? `Show ${name} bigger` : [name, look.words].filter(Boolean).join(", ")}
        disabled={!canEnlarge}
        onPress={() => setEnlarged({ tile: frame })}
        className="w-full overflow-hidden rounded-[20px] bg-card"
        style={{ aspectRatio: RATIO }}
      >
        <Picture bot={bot} look={look} frame={enlarged ? enlarged.tile : frame} live={live} />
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
      {canEnlarge && (
        <Button variant="secondary" disabled={state.controller === "user" || releasing} onPress={takeControl} className="mt-2 min-h-11 self-center rounded-full bg-foreground/10 px-5">
          <Text className="text-[17px]">Take control</Text>
        </Button>
      )}
      {canEnlarge && elsewhere && <Text className="px-4 text-center text-[13px] text-muted-foreground">You have control on another device.</Text>}
      {enlarged && (
        <Enlarged bot={bot} surface={surface} chat={chat} card={card} name={name} words={look.words} old={look.picture === "old"} live={live} onClose={close}>
          <Picture bot={bot} look={look} frame={frame} live={live} />
        </Enlarged>
      )}
    </>
  );
}

export function ScreenSection({ bot, chat, handOver, takeOver, onClose }: { bot: Bot; chat?: string; handOver?: HandOver; takeOver: boolean; onClose(): void }) {
  const shown = useStore((s) => shownSurface(s.computers, bot.id));
  const surface = takeOver && handOver ? handOver.surface : shown;
  return (
    <View className="gap-2">
      <LiveTile key={surface} bot={bot} surface={surface} chat={chat} card={handOver?.surface === surface ? handOver.card : undefined} takeOver={takeOver} onClose={onClose} />
    </View>
  );
}
