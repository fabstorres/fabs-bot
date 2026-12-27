import { router } from "expo-router";
import { Monitor, Search, WifiOff } from "lucide-react-native";
import { useState } from "react";
import { ActivityIndicator, FlatList, Pressable, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { openRow } from "@/chat";
import { BotShape, ShapeCluster } from "@/components/BotShape";
import { RoundButton } from "@/components/RoundButton";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { reconnect } from "@/connection";
import { botNote, buildRows, formatTime, type Flag, type Row } from "@/rows";
import { useStore } from "@/store";
import { useAccessibilityText } from "@/text-size";
import { useTheme } from "@/theme";
import { cn } from "@/lib/utils";

const FLAG_LABEL = { needs: "Needs you", unread: "Unread" } as const;

function FlagDot({ flag }: { flag: Exclude<Flag, null> }) {
  return <View className={cn("size-2.5 rounded-full", flag === "needs" ? "bg-waiting" : "bg-blue-500")} />;
}

function RowView({ row }: { row: Row }) {
  const bots = useStore((s) => s.bots);
  const stacked = useAccessibilityText();
  const status = useStore((s) => (row.kind === "bot" ? s.statuses[row.bot.id] : undefined));
  const name = row.kind === "bot" ? row.bot.name : row.title;
  const tag = row.kind === "bot" ? row.bot.label : "";
  const updated = row.kind === "bot" ? row.latest?.updatedAt : row.thread.updatedAt;
  const note = row.kind === "bot" ? botNote(row, status, bots) : { text: row.thread.preview, tone: "muted" as const };
  const label = [name, tag, row.flag && FLAG_LABEL[row.flag], note.text].filter(Boolean).join(", ");
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} testID={`${row.kind}-${name}`} onPress={() => openRow(row)} className="flex-row items-center gap-3 px-4 py-2.5 active:bg-accent">
      {row.kind === "bot" ? <BotShape shape={row.bot.shape} color={row.bot.color} state={status?.state} /> : <ShapeCluster bots={row.members} />}
      <View className="min-w-0 flex-1 gap-0.5">
        <View className={cn("gap-x-2", !stacked && "flex-row items-center")}>
          <View className={cn("min-w-0 flex-row items-center gap-1.5", !stacked && "flex-1")}>
            <Text numberOfLines={stacked ? 2 : 1} className="shrink text-base font-semibold">
              {name}
            </Text>
            {tag && !stacked ? (
              <View className="max-w-[45%] shrink-0 rounded-md bg-secondary px-1.5 py-0.5">
                <Text numberOfLines={1} className="text-xs text-muted-foreground">
                  {tag}
                </Text>
              </View>
            ) : null}
          </View>
          {updated ? (
            <Text numberOfLines={1} className="shrink-0 text-[13px] text-muted-foreground">
              {formatTime(updated)}
            </Text>
          ) : null}
        </View>
        <View className="flex-row items-center gap-2">
          <Text numberOfLines={1} className={cn("flex-1 text-sm", note.tone === "blocked" ? "text-blocked" : "text-muted-foreground")}>
            {note.text || " "}
          </Text>
          {row.flag && <FlagDot flag={row.flag} />}
        </View>
      </View>
    </Pressable>
  );
}

function OfflineNote() {
  const { colors } = useTheme();
  const connection = useStore((s) => s.connection);
  const hostname = useStore((s) => s.hostname);
  const loaded = useStore((s) => s.loaded);
  const away = connection === "offline";
  const hint = [loaded && "Showing the last list.", !away && "Check that Tailscale is on."].filter(Boolean).join(" ");
  return (
    <View accessibilityRole="alert" className="mx-4 mb-2 flex-row items-center gap-3 rounded-2xl bg-secondary py-2 pr-1 pl-4">
      <WifiOff size={18} color={colors["muted-foreground"]} />
      <View className="min-w-0 flex-1">
        <Text className="text-sm font-medium">{away ? "This iPhone is offline" : `Can't reach ${hostname ?? "your PC"}`}</Text>
        {hint ? <Text className="text-xs text-muted-foreground">{hint}</Text> : null}
      </View>
      <Button variant="ghost" size="sm" onPress={reconnect}>
        <Text>Retry</Text>
      </Button>
    </View>
  );
}

function Empty({ search }: { search: string | null }) {
  const loaded = useStore((s) => s.loaded);
  const offline = useStore((s) => s.offlineShown);
  const hostname = useStore((s) => s.hostname) ?? "your PC";
  if (search) return <Text className="mt-16 px-8 text-center text-muted-foreground">Nothing matches "{search}".</Text>;
  if (loaded) return <Text className="mt-16 px-8 text-center text-muted-foreground">No bots yet. Create one in Fabs Bot on {hostname}.</Text>;
  if (offline) return null;
  return (
    <View className="mt-16 items-center gap-3">
      <ActivityIndicator />
      <Text className="text-muted-foreground">Connecting to {hostname}…</Text>
    </View>
  );
}

export default function Bots() {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const bots = useStore((s) => s.bots);
  const threads = useStore((s) => s.threads);
  const hostname = useStore((s) => s.hostname);
  const connected = useStore((s) => s.connection === "connected");
  const offlineShown = useStore((s) => s.offlineShown);
  const [search, setSearch] = useState<string | null>(null);
  const rows = buildRows(bots, threads, search ?? "");

  return (
    <View className="flex-1 bg-background" style={{ paddingTop: insets.top }}>
      <View className="min-h-14 flex-row items-center gap-2 px-4 py-1.5">
        {search === null ? (
          <>
            <RoundButton icon={Monitor} label={`PC${hostname ? ` ${hostname}` : ""}, ${connected ? "connected" : "not connected"}`} onPress={() => router.navigate("/pc")}>
              <View className={cn("absolute right-0.5 bottom-0.5 size-3 rounded-full border-2 border-background", connected ? "bg-working" : "bg-muted-foreground")} />
            </RoundButton>
            <View className="flex-1" />
            <RoundButton icon={Search} label="Search" onPress={() => setSearch("")} />
          </>
        ) : (
          <>
            <View className="min-h-11 flex-1 flex-row items-center gap-2 rounded-full bg-secondary px-4 py-2">
              <Search size={16} color={colors["muted-foreground"]} />
              <TextInput
                autoFocus
                value={search}
                onChangeText={setSearch}
                placeholder="Search"
                placeholderTextColor={colors["muted-foreground"]}
                accessibilityLabel="Search bots and chats"
                autoCorrect={false}
                returnKeyType="search"
                className="flex-1 text-[1rem] text-foreground"
              />
            </View>
            <Button variant="ghost" onPress={() => setSearch(null)}>
              <Text>Cancel</Text>
            </Button>
          </>
        )}
      </View>
      {offlineShown && <OfflineNote />}
      <FlatList
        data={rows}
        keyExtractor={(row) => row.key}
        renderItem={({ item }) => <RowView row={item} />}
        ListEmptyComponent={<Empty search={search} />}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: insets.bottom + 16 }}
      />
    </View>
  );
}
