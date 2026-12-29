import { ChevronLeft, ChevronRight, File, Folder, type LucideIcon } from "lucide-react-native";
import { useState } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";
import { formatSize } from "../../../../shared/files";
import { Group, LoadNote, Note } from "@/components/settings/Section";
import { Text } from "@/components/ui/text";
import type { Desk, Entry } from "@/desk";
import { useStore } from "@/store";
import { useTheme } from "@/theme";
import { cn } from "@/lib/utils";

const FIRST = 50;

type RowProps = { icon: LucideIcon; title: string; detail?: string; label: string; opens?: boolean; waits?: boolean; onPress(): Promise<unknown> };

function Row({ icon: Icon, title, detail, label, opens, waits, onPress }: RowProps) {
  const { colors } = useTheme();
  const connected = useStore((s) => s.connection === "connected");
  const [busy, setBusy] = useState(false);
  const dimmed = waits || !connected;
  const disabled = busy || dimmed;

  const press = async () => {
    setBusy(true);
    await onPress();
    setBusy(false);
  };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, busy }}
      disabled={disabled}
      onPress={() => void press()}
      className={cn("min-h-12 flex-row items-center gap-3 px-4 py-2.5 active:bg-foreground/5", dimmed && "opacity-50")}
    >
      <Icon size={20} color={colors["muted-foreground"]} />
      <View className="min-w-0 flex-1">
        <Text numberOfLines={2} className="text-base">
          {title}
        </Text>
        {detail && <Text className="text-[13px] text-muted-foreground">{detail}</Text>}
      </View>
      {busy ? <ActivityIndicator /> : opens && <ChevronRight size={18} color={colors["muted-foreground"]} />}
    </Pressable>
  );
}

function EntryRow({ entry, desk }: { entry: Entry; desk: Desk }) {
  const opening = desk.useContents((s) => s.opening);
  const { name, path, dir } = entry;
  const size = formatSize(entry.size);
  if (dir) return <Row icon={Folder} title={name} label={`Folder ${name}`} opens onPress={() => desk.openFolder(path, name)} />;
  return <Row icon={File} title={name} detail={size} label={`File ${name}, ${size}`} waits={opening} onPress={() => desk.openFile(entry)} />;
}

function FolderList({ entries, path, desk }: { entries: Entry[]; path: string; desk: Desk }) {
  const [all, setAll] = useState(false);
  const names = path.split("/");
  const parent = names.at(-2) ?? "all files";
  const hidden = all ? 0 : Math.max(0, entries.length - FIRST);
  return (
    <Group>
      {path ? <Row key="up" icon={ChevronLeft} title={`Back to ${parent}`} label={`Back to ${parent}`} onPress={() => desk.openFolder(names.slice(0, -1).join("/"), parent)} /> : null}
      {entries.slice(0, entries.length - hidden).map((e) => (
        <EntryRow key={`entry-${e.path}`} entry={e} desk={desk} />
      ))}
      {hidden > 0 && (
        <Pressable key="more" accessibilityRole="button" onPress={() => setAll(true)} className="min-h-12 justify-center px-4 py-2.5 active:bg-foreground/5">
          <Text className="text-base font-medium">Show {hidden} more</Text>
        </Pressable>
      )}
    </Group>
  );
}

export function FilesSection({ desk }: { desk: Desk }) {
  const files = desk.useContents((s) => s.files);
  const entries = files.data?.entries;
  const path = files.data?.path ?? "";
  return (
    <View className="gap-2">
      {path ? (
        <Text role="heading" className="px-4 text-[15px] text-muted-foreground">
          {path.split("/").at(-1)}
        </Text>
      ) : null}
      {entries && (path || entries.length > 0) ? <FolderList key={path} entries={entries} path={path} desk={desk} /> : null}
      {entries?.length === 0 && <Note>{path ? "This folder is empty." : "Nothing here yet. Files the bot makes show up here."}</Note>}
      <LoadNote loaded={files} what="the files" />
    </View>
  );
}
