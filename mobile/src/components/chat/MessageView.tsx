import { Clock, Computer, FileQuestionMark, Hourglass, KeyRound, Monitor, Plug, Shapes, Webhook, type LucideIcon } from "lucide-react-native";
import { Component, memo, useState, type ReactNode } from "react";
import { Image, Pressable, Text as RNText, View } from "react-native";
import { clockTime } from "../../../../shared/clock";
import { formatSize } from "../../../../shared/files";
import { surfaceName } from "../../../../shared/screens";
import type { Bot, BotState, Message, MessagePart } from "../../../../shared/types";
import { workingLabel } from "../../../../shared/working";
import { fileSource } from "@/api";
import { openScreen, openThread, settleLimit, skipHandOver, useReady } from "@/chat";
import { BotShape } from "@/components/BotShape";
import { Markdown } from "@/components/Markdown";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { shareFile } from "@/files";
import { useHourCycle } from "@/hour-cycle";
import { useStore } from "@/store";
import { useAccessibilityText } from "@/text-size";
import { exchangeTarget, groupParts, routineName, type FilePart, type Item } from "@/thread";
import { useTheme } from "@/theme";
import { cn } from "@/lib/utils";
import { ApprovalCard } from "./ApprovalCard";
import { QuestionCard } from "./QuestionCard";

type ToolPart = Extract<MessagePart, { type: "tool" }>;
type LimitPart = Extract<MessagePart, { type: "limit" }>;
type ScreenPart = Extract<MessagePart, { type: "screen" }>;
type PcPart = Extract<MessagePart, { type: "html" | "connector" | "secret" | "webhook" | "webhook-setup" }>;

const ACTIVE: BotState[] = ["thinking", "working", "waiting", "blocked"];
const SETTLED = { done: "Handed back", skipped: "Skipped", closed: "Closed" } as const;

function InfoCard({ icon: Icon, title, detail, wrapTitle, children }: { icon: LucideIcon; title: string; detail: string; wrapTitle?: boolean; children?: ReactNode }) {
  const { colors } = useTheme();
  const largeText = useAccessibilityText();
  return (
    <View className={cn("max-w-full gap-3 rounded-2xl border border-border bg-card p-3", largeText ? "w-full" : "w-72")}>
      <View className="flex-row items-center gap-3">
        <View className="size-10 items-center justify-center rounded-xl bg-secondary">
          <Icon size={20} color={colors["muted-foreground"]} />
        </View>
        <View className="min-w-0 flex-1">
          <Text numberOfLines={wrapTitle ? undefined : 2} className="text-[15px] font-medium">
            {title}
          </Text>
          <Text className="text-[13px] text-muted-foreground">{detail}</Text>
        </View>
      </View>
      {children}
    </View>
  );
}

function describe(part: PcPart): { icon: LucideIcon; title: string; detail: string } {
  switch (part.type) {
    case "html":
      return { icon: Shapes, title: part.title || "Visual", detail: "A visual. Open Fabs Bot on your PC to see it." };
    case "connector":
      return { icon: Plug, title: `Connect ${part.name}`, detail: part.connected ? "Connected" : part.closed ? "Closed" : "App sign-in. Open Fabs Bot on your PC to connect it." };
    case "secret":
      return {
        icon: KeyRound,
        title: part.name,
        detail: part.status === "saved" ? "Saved securely" : part.status === "cancelled" ? "Not added" : "A secret for this bot. Open Fabs Bot on your PC to add it.",
      };
    case "webhook":
      return {
        icon: Webhook,
        title: "Webhook delivery",
        detail: part.state === "sending" ? "Sending to the webhook" : part.state === "received" ? "Received by the webhook" : "Not delivered to the webhook. Details are on your PC.",
      };
    case "webhook-setup":
      return { icon: Webhook, title: "Set up a webhook", detail: "Open Fabs Bot on your PC to set it up." };
  }
}

function LimitCard({ part, message }: { part: LimitPart; message: Message }) {
  const hourCycle = useHourCycle();
  const ready = useReady(message.threadId);
  const [busy, setBusy] = useState(false);
  const continues = part.auto && !part.ended;
  const settle = async () => {
    setBusy(true);
    await settleLimit(message, continues ? "cancel" : "continue");
    setBusy(false);
  };
  return (
    <InfoCard icon={Hourglass} title="Reached its usage limit" wrapTitle detail={`${continues ? "Continues" : "Resets"} at ${clockTime(part.until, hourCycle)}`}>
      {!part.ended && (
        <View className="flex-row justify-end">
          <Button variant={continues ? "ghost" : "outline"} size="sm" disabled={busy || !ready} onPress={() => void settle()} className="rounded-full">
            <Text>{continues ? "Cancel" : "Continue"}</Text>
          </Button>
        </View>
      )}
    </InfoCard>
  );
}

function ScreenCard({ part, index, message }: { part: ScreenPart; index: number; message: Message }) {
  const bot = useStore((s) => s.bots.find((b) => b.id === part.botId));
  const ready = useReady(message.threadId);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const surface = part.surface ?? "browser";
  const pending = !part.outcome && !!bot;
  const open = () => openScreen({ pathname: "/desk/[id]", params: { id: message.threadId, takeOver: part.botId, surface, messageId: message.id, partIndex: index } });
  const skip = async () => {
    setBusy(true);
    setProblem(null);
    const failed = await skipHandOver(message.threadId, { messageId: message.id, partIndex: index });
    setProblem(failed);
    if (failed) setBusy(false);
  };
  return (
    <InfoCard
      icon={surface === "computer" ? Computer : Monitor}
      title={`${bot?.name ?? "A former bot"}'s ${surfaceName(surface)}: ${part.reason}`}
      wrapTitle
      detail={pending ? "Needs you" : SETTLED[part.outcome ?? "closed"]}
    >
      {pending && (
        <View className="flex-row flex-wrap items-center justify-end gap-1">
          <Button variant="ghost" disabled={busy || !ready} onPress={() => void skip()} className="rounded-full">
            <Text className="text-muted-foreground">Skip</Text>
          </Button>
          <Button disabled={busy || !ready} onPress={open} className="rounded-full px-5">
            <Text>Open screen</Text>
          </Button>
        </View>
      )}
      {pending && problem && (
        <Text role="alert" className="text-sm text-failing">
          {problem}
        </Text>
      )}
    </InfoCard>
  );
}

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? <InfoCard icon={FileQuestionMark} title="This message can't be shown here" detail="Open Fabs Bot on your PC to read it." /> : this.props.children;
  }
}

const badgeOf = (name: string) => {
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot + 1) : "";
  return ext === "md" ? "M↓" : ext.slice(0, 4).toUpperCase() || "FILE";
};

function FileChip({ fileId, name, size }: { fileId: string; name: string; size: number }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`File ${name}, ${formatSize(size)}`}
      onPress={() => void shareFile(fileId, name)}
      className="w-64 max-w-full flex-row items-center gap-3 rounded-2xl border border-border bg-card p-3 active:bg-accent"
    >
      <View className="size-10 items-center justify-center rounded-xl bg-secondary">
        <RNText maxFontSizeMultiplier={1.2} className="text-[10px] font-bold text-muted-foreground">
          {badgeOf(name)}
        </RNText>
      </View>
      <View className="min-w-0 flex-1">
        <Text numberOfLines={2} className="text-[15px] font-medium">
          {name}
        </Text>
        <Text className="text-[13px] text-muted-foreground">{formatSize(size)}</Text>
      </View>
    </Pressable>
  );
}

function Picture({ file, width, square }: { file: FilePart; width: number; square: boolean }) {
  const [ratio, setRatio] = useState(4 / 3);
  const [failed, setFailed] = useState(false);
  const source = fileSource(file.fileId);
  if (!source || failed) return <FileChip fileId={file.fileId} name={file.name} size={file.size} />;
  return (
    <Pressable accessibilityRole="imagebutton" accessibilityLabel={`Picture ${file.name}`} onPress={() => void shareFile(file.fileId, file.name)}>
      <Image
        source={source}
        resizeMode="cover"
        onLoad={(e) => setRatio(Math.min(2, Math.max(0.5, e.nativeEvent.source.width / e.nativeEvent.source.height)))}
        onError={() => setFailed(true)}
        style={{ width, aspectRatio: square ? 1 : ratio }}
        className="rounded-2xl border border-border bg-muted"
      />
    </Pressable>
  );
}

function Pictures({ files }: { files: FilePart[] }) {
  if (files.length === 1) return <Picture file={files[0]!} width={240} square={false} />;
  return (
    <View className="w-[244px] flex-row flex-wrap gap-1">
      {files.map((f) => (
        <Picture key={f.fileId} file={f} width={120} square />
      ))}
    </View>
  );
}

function ToolLine({ tool, from }: { tool: ToolPart; from?: Bot }) {
  const { colors } = useTheme();
  const bots = useStore((s) => s.bots);
  const threads = useStore((s) => s.threads);
  const to = exchangeTarget(tool, bots);
  const routine = routineName(tool);
  const live = tool.status === "running";
  const channel = to && from && threads.find((t) => t.kind === "backchannel" && t.memberIds.includes(from.id) && t.memberIds.includes(to.id));
  if (routine)
    return (
      <View className="flex-row items-center gap-1 self-center px-2 py-0.5">
        <Text className="text-xs text-muted-foreground">{live ? "Creating routine" : "Created routine"}</Text>
        <Clock size={13} color={colors["muted-foreground"]} />
        <Text numberOfLines={1} className="shrink text-xs font-medium text-muted-foreground">
          {routine}
        </Text>
      </View>
    );
  if (!to) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Exchange with ${to.name}`}
      disabled={!channel}
      onPress={() => channel && openThread(channel.id)}
      className="flex-row items-center gap-1 self-center rounded-full px-2 py-0.5 active:bg-accent"
    >
      <Text className="text-xs text-muted-foreground">{live ? "Messaging" : "Messaged"}</Text>
      <BotShape shape={to.shape} color={to.color} size={14} state={live ? "working" : "idle"} />
      <Text numberOfLines={1} className="shrink text-xs font-medium text-muted-foreground">
        {to.name}
        {live ? "…" : ""}
      </Text>
    </Pressable>
  );
}

function WorkingLine({ message, bot }: { message: Message; bot?: Bot }) {
  const status = useStore((s) => (bot ? s.statuses[bot.id] : undefined));
  const own = status && status.threadId === message.threadId && ACTIVE.includes(status.state) ? status.text : "";
  const tool = message.parts.findLast((p): p is ToolPart => p.type === "tool");
  return (
    <View accessibilityRole="progressbar" className="flex-row items-center gap-2 py-1 pl-1">
      {bot && <BotShape shape={bot.shape} color={bot.color} size={22} state="working" />}
      <Text numberOfLines={1} className="shrink text-sm text-muted-foreground">
        {own || (tool ? workingLabel(tool.name) : "Thinking…")}
      </Text>
    </View>
  );
}

export function Bubble({ text, mine, error }: { text: string; mine: boolean; error?: boolean }) {
  return (
    <View className={cn("max-w-[85%] rounded-3xl px-4 py-2.5", mine ? "bg-primary" : "bg-secondary", error && "bg-red-100 dark:bg-red-500/20")}>
      <Markdown source={text} tone={mine ? "user" : "bot"} />
    </View>
  );
}

function PartView({ part, index, message, bot, error, onSomethingElse }: { part: MessagePart; index: number; message: Message; bot?: Bot; error: boolean; onSomethingElse(messageId: string, partIndex: number): void }) {
  const mine = message.author === "user";
  switch (part.type) {
    case "text":
      return <Bubble text={part.text} mine={mine} error={error} />;
    case "file":
      return <FileChip fileId={part.fileId} name={part.name} size={part.size} />;
    case "tool":
      return <ToolLine tool={part} from={bot} />;
    case "question":
      return <QuestionCard part={part} index={index} message={message} onSomethingElse={onSomethingElse} />;
    case "approval":
      return <ApprovalCard part={part} threadId={message.threadId} />;
    case "limit":
      return <LimitCard part={part} message={message} />;
    case "screen":
      return <ScreenCard part={part} index={index} message={message} />;
    case "html":
    case "connector":
    case "secret":
    case "webhook":
    case "webhook-setup":
      return <InfoCard {...describe(part)} />;
    default:
      return null;
  }
}

function MessageBody({ item, onSomethingElse }: { item: Item; onSomethingElse(messageId: string, partIndex: number): void }) {
  const m = item.message;
  const bot = useStore((s) => s.bots.find((b) => b.id === m.botId));
  const bots = useStore((s) => s.bots);
  if (m.author === "system")
    return (
      <Text selectable className="py-1 text-center text-xs text-muted-foreground">
        {m.parts.map((p) => (p.type === "text" ? p.text.split("\n")[0] : "")).join(" ")}
      </Text>
    );
  const mine = m.author === "user";
  const { groups, strippedVisual, skipped } = groupParts(m.parts, bots, !mine);
  return (
    <View className={cn("gap-1.5", mine ? "items-end" : "items-start")}>
      {item.author && (
        <View className="ml-1 flex-row items-center gap-1.5">
          {bot && <BotShape shape={bot.shape} color={bot.color} size={18} />}
          <Text className="text-[13px] font-semibold">{bot?.name ?? "A former bot"}</Text>
        </View>
      )}
      {groups.map((g, i) =>
        g.kind === "pictures" ? (
          <Pictures key={i} files={g.files} />
        ) : (
          <PartView key={i} part={g.part} index={g.index} message={m} bot={bot} error={m.status === "error" && i === groups.length - 1} onSomethingElse={onSomethingElse} />
        ),
      )}
      {!mine && m.status !== "streaming" && groups.length === 0 && !skipped && (
        <View className="rounded-2xl border border-border px-4 py-2.5">
          <Text className="text-sm text-muted-foreground">{strippedVisual ? "This visual isn't available here." : "No reply"}</Text>
        </View>
      )}
      {m.status === "streaming" && <WorkingLine message={m} bot={bot} />}
    </View>
  );
}

export const MessageView = memo(
  function MessageView({ item, onSomethingElse }: { item: Item; onSomethingElse(messageId: string, partIndex: number): void }) {
    return (
      <View className={cn("px-4 pt-1.5", item.gap && "pt-3")}>
        {item.time && <Text className="pt-2 pb-3 text-center text-xs text-muted-foreground">{item.time}</Text>}
        <Boundary>
          <MessageBody item={item} onSomethingElse={onSomethingElse} />
        </Boundary>
      </View>
    );
  },
  (a, b) => a.item.message === b.item.message && a.item.time === b.item.time && a.item.author === b.item.author && a.item.gap === b.item.gap && a.onSomethingElse === b.onSomethingElse,
);
