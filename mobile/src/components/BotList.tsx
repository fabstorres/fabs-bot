import { ListFilter, Monitor, Plus, Search } from "lucide-react-native";
import { useState } from "react";
import { ActivityIndicator, FlatList, Keyboard, Pressable, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { openRow, openScreen } from "@/chat";
import { BotShape, ShapeCluster } from "@/components/BotShape";
import { FilterMenu } from "@/components/FilterMenu";
import { FLAG_LABEL, FlagDot } from "@/components/FlagDot";
import { OfflineNote } from "@/components/OfflineNote";
import { RoundButton } from "@/components/RoundButton";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useHome } from "@/home";
import { cn } from "@/lib/utils";
import { botNote, buildRows, type Flag, holds, type Row } from "@/rows";
import { useStore } from "@/store";
import { useAccessibilityText } from "@/text-size";
import { useTheme } from "@/theme";

const PICTURE = 32;

function RowView({ row, selected, onPress }: { row: Row; selected: boolean; onPress(): void }) {
  const largeText = useAccessibilityText();
  const bots = useStore((s) => s.bots);
  const status = useStore((s) => (row.kind === "bot" ? s.statuses[row.bot.id] : undefined));
  const name = row.kind === "bot" ? row.bot.name : row.title;
  const tag = row.kind === "bot" ? row.bot.label : "";
  const note = row.kind === "bot" ? botNote(row, status, bots).text : row.thread.preview;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[name, tag, row.flag && FLAG_LABEL[row.flag], note].filter(Boolean).join(", ")}
      accessibilityState={{ selected }}
      testID={`${row.kind}-${name}`}
      onPress={onPress}
      className={cn("min-h-12 flex-row items-center gap-3 rounded-[17px] px-2 py-1.5 active:bg-sidebar-accent", selected && "bg-sidebar-accent")}
    >
      {row.kind === "bot" ? <BotShape shape={row.bot.shape} color={row.bot.color} size={PICTURE} state={status?.state} /> : <ShapeCluster bots={row.members} size={PICTURE} />}
      <Text numberOfLines={largeText ? 2 : 1} className="min-w-0 flex-1 text-[17px]">
        {name}
      </Text>
      {row.flag && <FlagDot flag={row.flag} className="mr-1" />}
    </Pressable>
  );
}

function Empty({ search, filter }: { search: string | null; filter: Flag }) {
  const loaded = useStore((s) => s.loaded);
  const offline = useStore((s) => s.offlineShown);
  if (search) return <Text className="mt-16 px-6 text-center text-muted-foreground">Nothing matches "{search}".</Text>;
  if (loaded && filter) return <Text className="mt-16 px-6 text-center text-muted-foreground">{filter === "unread" ? "Nothing unread." : "Nothing needs you."}</Text>;
  if (loaded) return <Text className="mt-16 px-6 text-center text-muted-foreground">No bots yet. Tap + to make one.</Text>;
  return offline ? null : <ActivityIndicator className="mt-16" />;
}

function SettingsRow() {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const connected = useStore((s) => s.connection === "connected");
  const hostname = useStore((s) => s.hostname) ?? "Your PC";
  return (
    <View className="px-3 pt-2" style={{ paddingBottom: Math.max(insets.bottom, 12) }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`PC and settings, ${connected ? "connected" : "not connected"}`}
        onPress={() => openScreen("/settings")}
        className="min-h-12 flex-row items-center gap-3 rounded-[17px] px-2 py-1.5 active:bg-sidebar-accent"
      >
        <View className="size-8 items-center justify-center rounded-full bg-sidebar-accent">
          <Monitor size={16} color={colors.foreground} />
          <View className={cn("absolute -right-0.5 -bottom-0.5 size-3 rounded-full border-2 border-sidebar", connected ? "bg-working" : "bg-muted-foreground")} />
        </View>
        <Text numberOfLines={1} className="min-w-0 flex-1 text-[17px]">
          {hostname}
        </Text>
      </Pressable>
    </View>
  );
}

export function BotList() {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const bots = useStore((s) => s.bots);
  const threads = useStore((s) => s.threads);
  const offlineShown = useStore((s) => s.offlineShown);
  const loaded = useStore((s) => s.loaded);
  const threadId = useHome((s) => s.threadId);
  const [search, setSearch] = useState<string | null>(null);
  const [filter, setFilter] = useState<Flag>(null);
  const [filtering, setFiltering] = useState(false);
  const rows = buildRows(bots, threads, search ?? "");
  const active = search === null && rows.length > 0 ? filter : null;
  const shown = threads.find((t) => t.id === threadId);

  const pick = (row: Row) => {
    Keyboard.dismiss();
    setSearch(null);
    openRow(row);
  };

  return (
    <View className="flex-1 bg-sidebar" style={{ paddingTop: insets.top }}>
      <View className="mb-2 min-h-11 flex-row items-center gap-2 px-4">
        {search === null ? (
          <>
            <RoundButton icon={Search} label="Search" onPress={() => setSearch("")} />
            <View className="flex-1" />
            <RoundButton icon={ListFilter} label={filter ? `Filter, ${FLAG_LABEL[filter]}` : "Filter"} onPress={() => setFiltering(true)} />
            <RoundButton icon={Plus} label="New bot" onPress={() => openScreen("/new-bot")} />
          </>
        ) : (
          <>
            <View className="min-h-11 flex-1 flex-row items-center gap-2 rounded-full bg-sidebar-accent px-4 py-2">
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
                className="flex-1 text-[17px] text-foreground"
              />
            </View>
            <Button variant="ghost" onPress={() => setSearch(null)} className="px-2">
              <Text>Cancel</Text>
            </Button>
          </>
        )}
      </View>
      {offlineShown && <OfflineNote showing={loaded ? "Showing the last list." : undefined} />}
      <FlatList
        key={filter}
        data={active ? rows.filter((row) => row.flag === active) : rows}
        keyExtractor={(row) => row.key}
        renderItem={({ item }) => <RowView row={item} selected={!!shown && holds(item, shown)} onPress={() => pick(item)} />}
        ListHeaderComponent={active ? <Text className="px-2 py-2 text-[15px] text-muted-foreground">{FLAG_LABEL[active]}</Text> : undefined}
        ListEmptyComponent={<Empty search={search} filter={active} />}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="px-3 pb-4"
      />
      <SettingsRow />
      {filtering && (
        <FilterMenu
          rows={rows}
          filter={filter}
          onPick={(picked) => {
            setFilter(picked);
            setFiltering(false);
          }}
          onClose={() => setFiltering(false)}
        />
      )}
    </View>
  );
}
