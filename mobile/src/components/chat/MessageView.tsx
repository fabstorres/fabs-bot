import { Clock, Computer, FileQuestionMark, Hourglass, KeyRound, Monitor, Plug, Shapes, Webhook, type LucideIcon } from "lucide-react-native";
import { Component, memo, useState, type ReactNode } from "react";
import { Image, Pressable, Text as RNText, View } from "react-native";
import { clockTime } from "../../../../shared/clock";
import { formatSize } from "../../../../shared/files";
import { surfaceName } from "../../../../shared/screens";
import type { Bot, Message, MessagePart } from "../../../../shared/types";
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

const SAME: (keyof Item)[] = ["message", "time", "author", "gap", "joinsAbove", "joinsBelow"];
const SETTLED = { done: "Handed back", skipped: "Skipped", closed: "Closed" } as const;

function InfoCard({ icon: Icon, title, detail, wrapTitle, children }: { icon: LucideIcon; title: string; detail: string; wrapTitle?: boolean; children?: ReactNode }) {
  const { colors } = useTheme();
  const largeText = useAccessibilityText();
  return (
    <View className={cn("max-w-full gap-3 rounded-2xl border border-border bg-background p-3", largeText ? "w-full" : "w-72")}>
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
  const open = () => openScreen({ pathname: "/bot/[id]/computer", params: { id: part.botId, chat: message.threadId, surface, messageId: message.id, partIndex: index } });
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

export function FileBox({ name, detail }: { name: string; detail?: string }) {
  return (
    <View className="w-64 max-w-full flex-row items-center gap-3 rounded-2xl border border-border bg-background p-3 group-active:bg-accent">
      <View className="size-10 items-center justify-center rounded-xl bg-secondary">
        <RNText maxFontSizeMultiplier={1.2} className="text-[10px] font-bold text-muted-foreground">
          {badgeOf(name)}
        </RNText>
      </View>
      <View className="min-w-0 flex-1">
        <Text numberOfLines={2} className="text-[15px] font-medium">
          {name}
        </Text>
        {detail && <Text className="text-[13px] text-muted-foreground">{detail}</Text>}
      </View>
    </View>
  );
}

function FileChip({ fileId, name, size }: { fileId: string; name: string; size: number }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`File ${name}, ${formatSize(size)}`} onPress={() => void shareFile(fileId, name)} className="group max-w-full">
      <FileBox name={name} detail={formatSize(size)} />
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

export function Bubble({ text, mine, error, joinsAbove, joinsBelow }: { text: string; mine: boolean; error?: boolean; joinsAbove?: boolean; joinsBelow?: boolean }) {
  return (
    <View
      className={cn(
        "max-w-[88%] rounded-[20px] px-3.5 py-2",
        mine ? "bg-bubble" : "bg-secondary",
        joinsAbove && (mine ? "rounded-tr-md" : "rounded-tl-md"),
        joinsBelow && (mine ? "rounded-br-md" : "rounded-bl-md"),
        error && "bg-red-100 dark:bg-red-500/20",
      )}
    >
      <Markdown source={text} tone={mine ? "user" : "bot"} />
    </View>
  );
}

type PartProps = { part: MessagePart; index: number; message: Message; bot?: Bot; error: boolean; joinsAbove: boolean; joinsBelow: boolean; onSomethingElse(messageId: string, partIndex: number): void };

function PartView({ part, index, message, bot, error, joinsAbove, joinsBelow, onSomethingElse }: PartProps) {
  const mine = message.author === "user";
  switch (part.type) {
    case "text":
      return <Bubble text={part.text} mine={mine} error={error} joinsAbove={joinsAbove} joinsBelow={joinsBelow} />;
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

function MessageBody({ item, multi, onSomethingElse }: { item: Item; multi: boolean; onSomethingElse(messageId: string, partIndex: number): void }) {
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
    <View className={cn("gap-2", mine ? "items-end" : "items-start", multi && !mine && "pl-7")}>
      {item.author && <Text className="ml-3.5 text-[13px] text-muted-foreground">{bot?.name ?? "A former bot"}</Text>}
      {groups.map((g, i) =>
        g.kind === "pictures" ? (
          <Pictures key={i} files={g.files} />
        ) : (
          <PartView
            key={i}
            part={g.part}
            index={g.index}
            message={m}
            bot={bot}
            error={m.status === "error" && i === groups.length - 1}
            joinsAbove={i > 0 || item.joinsAbove}
            joinsBelow={i < groups.length - 1 || item.joinsBelow}
            onSomethingElse={onSomethingElse}
          />
        ),
      )}
      {!mine && m.status !== "streaming" && groups.length === 0 && !skipped && (
        <View className="rounded-2xl border border-border px-4 py-2.5">
          <Text className="text-sm text-muted-foreground">{strippedVisual ? "This visual isn't available here." : "No reply"}</Text>
        </View>
      )}
      {multi && !mine && bot && !item.joinsBelow && (
        <View accessibilityElementsHidden className="absolute bottom-0 left-0">
          <BotShape shape={bot.shape} color={bot.color} size={22} />
        </View>
      )}
    </View>
  );
}

function NewLine() {
  return (
    <View accessible accessibilityLabel="New messages" className="flex-row items-center gap-3 pt-2 pb-3">
      <View className="h-px flex-1 bg-blue-500/50" />
      <Text className="text-[13px] font-semibold text-blue-600 dark:text-blue-400">NEW</Text>
      <View className="h-px flex-1 bg-blue-500/50" />
    </View>
  );
}

type MessageProps = { item: Item; multi: boolean; isNew: boolean; onSomethingElse(messageId: string, partIndex: number): void };

export const MessageView = memo(
  function MessageView({ item, multi, isNew, onSomethingElse }: MessageProps) {
    return (
      <View className={cn("px-4 pt-2", item.gap && "pt-3")}>
        {isNew && <NewLine />}
        {item.time && <Text className="pt-2 pb-3 text-center text-[13px] text-muted-foreground">{item.time}</Text>}
        <Boundary>
          <MessageBody item={item} multi={multi} onSomethingElse={onSomethingElse} />
        </Boundary>
      </View>
    );
  },
  (a, b) => SAME.every((key) => a.item[key] === b.item[key]) && a.multi === b.multi && a.isNew === b.isNew && a.onSomethingElse === b.onSomethingElse,
);
