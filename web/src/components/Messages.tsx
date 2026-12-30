import { useState, type ComponentPropsWithoutRef } from "react";
import { flushSync } from "react-dom";
import Markdown, { type Components, type ExtraProps } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import { Clock, Computer, Download, Eye, EyeOff, Hourglass, KeyRound, Monitor, ShieldCheck, Zap } from "lucide-react";
import { clockTime } from "../../../shared/clock";
import { formatSize } from "../../../shared/files";
import { hideDeleted, type MdNode, splitMentions, textNodes } from "../../../shared/mentions";
import { chosenOptions, customAnswerIndex, isCardAnswer, isSomethingElse, letterOf, type QuestionPart } from "../../../shared/questions";
import { cleanDisplayText } from "../../../shared/visuals";
import type { Bot, BotState, Message, MessagePart } from "../../../shared/types";
import { workingLabel } from "../../../shared/working";
import { api, formatTimeLine, isImage } from "../api";
import { useToday } from "../hooks";
import { messageRuns } from "../messageRuns";
import { isConnected, openDirect, openModal, openNestedThread, openScreen, useStore } from "../store";
import { nameColor, useTheme } from "../theme";
import { BotAvatar } from "./BotAvatar";
import { CodeBlock } from "./CodeBlock";
import { BubbleMenu, MessageActions } from "./MessageActions";
import { ConnectorCard } from "./ConnectApp";
import { ScreenThumb, settleHandOver } from "./Screen";
import { MentionChip } from "./MentionChip";
import { VisualCard } from "./Visual";
import { WebhookDelivery, WebhookSetupCard } from "./Webhook";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { cn } from "@/lib/utils";

type ToolPart = Extract<MessagePart, { type: "tool" }>;
type FilePart = Extract<MessagePart, { type: "file" }>;

/** The teammate a message_bot call went to, read from its "<Name>: <message>" summary. */
const exchangeTarget = (p: ToolPart, bots: Bot[]) => (/message_bot$/.test(p.name) ? bots.find((b) => p.summary.startsWith(`${b.name}: `)) : undefined);

const routineName = (p: ToolPart) => (/schedule_routine$/.test(p.name) && p.status !== "error" && p.summary.startsWith("routine: ") ? p.summary.slice(9) : "");

const isEvent = (p: ToolPart, bots: Bot[]) => !!routineName(p) || !!exchangeTarget(p, bots);

type PartGroup = { kind: "images"; files: FilePart[] } | { kind: "part"; part: MessagePart; index: number };

/** Consecutive images form a grid; teammate exchanges and routine notices stand on their own and other tool calls stay out of the chat. */
function groupParts(parts: MessagePart[], bots: Bot[], cleanMarkers: boolean) {
  const out: PartGroup[] = [];
  let strippedVisual = false;
  parts.forEach((p, index) => {
    if (p.type === "tool" && !isEvent(p, bots)) return;
    if (p.type === "file" && isImage(p.name)) {
      const last = out[out.length - 1];
      if (last?.kind === "images") last.files.push(p);
      else out.push({ kind: "images", files: [p] });
    } else if (p.type === "text") {
      if (cleanMarkers) {
        const cleaned = cleanDisplayText(p.text);
        if (cleaned.hadVisual) strippedVisual = true;
        if (cleaned.text.trim()) out.push({ kind: "part", part: { type: "text", text: cleaned.text }, index });
      } else if (p.text.trim()) {
        out.push({ kind: "part", part: p, index });
      }
    } else {
      out.push({ kind: "part", part: p, index });
    }
  });
  return { groups: out, strippedVisual };
}

const isBubble = (g: PartGroup) => g.kind === "part" && g.part.type === "text";
const isNotice = (g: PartGroup) => g.kind === "part" && g.part.type === "tool";

const markdownOf = (groups: PartGroup[]) => groups.flatMap((g) => (g.kind === "part" && g.part.type === "text" ? g.part.text : [])).join("\n\n");

function hasBubble(m: Message, bots: Bot[]) {
  const { groups } = groupParts(m.parts, bots, true);
  return groups.length === 0 || groups.some(isBubble);
}

export function MessageList({
  messages,
  bots,
  multi,
  onSelectOther,
}: {
  messages: Message[];
  bots: Bot[];
  multi: boolean;
  onSelectOther?: (messageId: string, index: number) => void;
}) {
  const today = useToday();
  const unreadFrom = useStore((s) => s.unreadFrom);
  return messageRuns(messages.filter((m) => !isCardAnswer(m)), unreadFrom).flatMap(({ unread, timeLine, messages: run }) => {
    const first = run[0]!;
    const working = run.some((m) => m.status === "streaming");
    const avatarOn = multi && !working ? run.findLast((m) => hasBubble(m, bots)) : undefined;
    return [
      unread && <UnreadLine key={`unread-${first.id}`} />,
      timeLine && <TimeLine key={`time-${first.id}`} at={first.createdAt} today={today} />,
      ...run.map((m) => (
        <MessageView
          key={m.id}
          m={m}
          bots={bots}
          multi={multi}
          showName={multi && m === first}
          showAvatar={m === avatarOn}
          gap={!unread && !timeLine && m === first}
          onSelectOther={onSelectOther}
        />
      )),
    ];
  });
}

function keepInView(line: HTMLElement | null) {
  const log = line?.closest<HTMLElement>("[role=log]");
  const list = line?.parentElement;
  if (!line || !log || !list || log.scrollTop !== 0) return;
  const last = list.lastElementChild;
  let position = 0;
  const show = () => {
    if (position !== 0 || line.getBoundingClientRect().top < log.getBoundingClientRect().top) line.scrollIntoView();
    position = log.scrollTop;
  };
  const release = () => {
    resizes.disconnect();
    log.removeEventListener("scroll", hold);
    log.style.overflowAnchor = "";
  };
  const hold = () => {
    const following = position === 0 && list.querySelector("[data-status=streaming]");
    if (following || log.scrollTop !== position || list.lastElementChild !== last) release();
    else show();
  };
  const resizes = new ResizeObserver(hold);
  resizes.observe(list);
  log.addEventListener("scroll", hold);
  log.style.overflowAnchor = "none";
  show();
  return release;
}

function UnreadLine() {
  return (
    <div
      ref={keepInView}
      role="separator"
      aria-label="Unread"
      className="mx-auto flex w-full max-w-3xl scroll-mt-4 items-center gap-2 pt-4 pb-1 text-xs text-blue-600 before:h-px before:flex-1 before:bg-blue-500/50 after:h-px after:flex-1 after:bg-blue-500/50 dark:text-blue-400"
    >
      Unread
    </div>
  );
}

function TimeLine({ at, today }: { at: number; today: number }) {
  return (
    <time dateTime={new Date(at).toISOString()} className="self-center pt-4 pb-1 text-xs text-muted-foreground first:pt-0">
      {formatTimeLine(at, today)}
    </time>
  );
}

function BotName({ bot, className }: { bot?: Bot; className?: string }) {
  const dark = useTheme((s) => s.dark);
  return (
    <span className={cn("text-[13px] font-medium wrap-anywhere text-muted-foreground", className)} style={{ color: bot && nameColor(bot.color, dark) }}>
      {bot?.name ?? "A former bot"}
    </span>
  );
}

function MessageView({
  m,
  bots,
  multi,
  showName,
  showAvatar,
  gap,
  onSelectOther,
}: {
  m: Message;
  bots: Bot[];
  multi: boolean;
  showName: boolean;
  showAvatar: boolean;
  gap: boolean;
  onSelectOther?: (messageId: string, index: number) => void;
}) {
  const [near, setNear] = useState(false);
  if (m.author === "system") {
    return (
      <p className="mx-auto w-full max-w-3xl py-1 text-center text-xs text-muted-foreground">
        {m.parts.map((p) => (p.type === "text" ? p.text.split("\n")[0] : "")).join(" ")}
      </p>
    );
  }
  const mine = m.author === "user";
  const bot = bots.find((b) => b.id === m.botId);
  const { groups, strippedVisual } = groupParts(m.parts, bots, !mine);
  const empty = groups.length === 0;
  const hasWide = groups.some((g) => g.kind === "part" && g.part.type === "html" && g.part.wide);
  const lastBubble = groups.findLastIndex(isBubble);
  const markdown = markdownOf(groups);
  const actionsAt = groups.findLastIndex((g) => !isNotice(g));
  const avatar = showAvatar && bot && <BotAvatar shape={bot.shape} color={bot.color} size={28} className="absolute bottom-0 left-1" />;
  const bubbleRow = multi && !mine && "relative pl-9.5";
  return (
    <div
      className={cn(
        "message group/message relative flex w-full flex-col gap-1.5 animate-in fade-in-0 slide-in-from-bottom-1",
        !hasWide && "mx-auto max-w-3xl",
        !hasWide && (mine ? "items-end" : "items-start"),
        gap && "mt-3",
      )}
      data-author={mine ? "user" : (bot?.name ?? "bot")}
      data-status={m.status}
      onPointerEnter={() => flushSync(() => setNear(true))}
      onFocus={(e) => e.target.matches(":focus-visible") && setNear(true)}
    >
      {showName && !mine && <BotName bot={bot} className={cn("pl-12.5", hasWide && "mx-auto w-full max-w-3xl")} />}
      {groups.map((g, i) => {
        const key = g.kind === "part" && g.part.type === "html" ? `html-${g.part.fileId}` : i;
        const isWide = g.kind === "part" && g.part.type === "html" && g.part.wide;
        const node =
          g.kind === "images" ? (
            <ImageGrid files={g.files} />
          ) : (
            <Part part={g.part} index={g.index} message={m} markdown={markdown} near={near} bot={bot} bots={bots} error={m.status === "error" && i === groups.length - 1} onSelectOther={onSelectOther} />
          );
        const actionsHere = i === actionsAt && "message-end";
        if (isWide) return <div key={key} className={cn("mx-auto w-full max-w-5xl", actionsHere)}>{node}</div>;
        return (
          <div key={key} className={cn("flex w-full flex-col", hasWide && "mx-auto max-w-3xl", mine ? "items-end" : "items-start", isBubble(g) && bubbleRow, actionsHere)}>
            {i === lastBubble && avatar}
            {node}
          </div>
        );
      })}
      {!mine && m.status !== "streaming" && empty && (
        <div className={cn("message-end", bubbleRow)}>
          {avatar}
          <div className="rounded-2xl border bg-background px-4 py-3 text-sm text-muted-foreground" role="status">
            {strippedVisual ? "This visual isn't available." : "No reply"}
          </div>
        </div>
      )}
      {m.status === "streaming" && <WorkingStatus message={m} bot={bot} className={cn(hasWide && "mx-auto w-full max-w-3xl")} />}
      {m.status !== "streaming" && (empty || actionsAt >= 0) && <MessageActions message={m} markdown={markdown} mine={mine} near={near} />}
    </div>
  );
}

function remarkMentions(bots: Bot[]) {
  return () => (tree: MdNode) => {
    for (const { node, parent } of [...textNodes(tree)]) {
      if (!node.value?.includes("<@")) continue;
      const pieces = splitMentions(node.value, bots);
      const nodes = pieces.map((p) =>
        typeof p === "string"
          ? { type: "text", value: hideDeleted(p) }
          : { type: "mention", data: { hName: "span", hProperties: { dataMention: p.bot.id } }, children: [{ type: "text", value: p.text }] },
      );
      parent.children!.splice(parent.children!.indexOf(node), 1, ...nodes);
    }
  };
}

const REHYPE_PLUGINS = [rehypeHighlight];

function MarkdownLink({ node: _node, ...props }: ComponentPropsWithoutRef<"a"> & { node?: unknown }) {
  return <a {...props} target="_blank" rel="noreferrer" />;
}

function MentionSpan({ id, ...props }: ComponentPropsWithoutRef<"span"> & { id: string }) {
  const mention = useStore((s) => s.bots.find((b) => b.id === id));
  return mention ? <MentionChip bot={mention} onClick={() => void openDirect(mention.id)} /> : <span {...props} />;
}

function MarkdownSpan({ node, ...props }: ComponentPropsWithoutRef<"span"> & ExtraProps) {
  const mentionId = node?.properties?.dataMention;
  return typeof mentionId === "string" ? <MentionSpan id={mentionId} {...props} /> : <span {...props} />;
}

const MARKDOWN_COMPONENTS: Components = {
  a: MarkdownLink,
  pre: CodeBlock,
  span: MarkdownSpan,
};

function Part({
  part,
  index,
  message,
  markdown,
  near,
  bot,
  bots,
  error,
  onSelectOther,
}: {
  part: MessagePart;
  index: number;
  message: Message;
  markdown: string;
  near: boolean;
  bot?: Bot;
  bots: Bot[];
  error: boolean;
  onSelectOther?: (messageId: string, index: number) => void;
}) {
  switch (part.type) {
    case "text": {
      const mine = message.author === "user";
      return (
        <BubbleMenu message={message} markdown={markdown} near={near}>
          <div
            className={cn(
              "bubble max-w-[88%] rounded-3xl px-[18px] py-3 text-base leading-[1.45] wrap-anywhere pointer-coarse:select-none",
              mine ? "bubble-user bg-bubble-user text-bubble-user-foreground" : "bg-bubble",
              error && "bg-red-50 dark:bg-red-500/15",
            )}
          >
            <Markdown
              remarkPlugins={[remarkGfm, remarkBreaks, remarkMentions(bots)]}
              rehypePlugins={REHYPE_PLUGINS}
              components={MARKDOWN_COMPONENTS}
            >
              {part.text}
            </Markdown>
          </div>
        </BubbleMenu>
      );
    }
    case "tool":
      return routineName(part) ? <RoutineEvent tool={part} name={routineName(part)} /> : <Exchange tool={part} from={bot} />;
    case "file":
      return <FileChip fileId={part.fileId} name={part.name} size={part.size} />;
    case "html":
      return <VisualCard fileId={part.fileId} title={part.title} wide={part.wide} />;
    case "question":
      return <QuestionCard part={part} index={index} message={message} bots={bots} onSelectOther={onSelectOther} />;
    case "approval":
      return <ApprovalCard part={part} />;
    case "screen":
      return <ScreenCard part={part} index={index} message={message} />;
    case "webhook":
      return <WebhookDelivery part={part} />;
    case "webhook-setup":
      return <WebhookSetupCard threadId={message.threadId} />;
    case "connector":
      return <ConnectorCard part={part} index={index} message={message} />;
    case "secret":
      return <SecretCard part={part} index={index} message={message} />;
    case "limit":
      return <LimitCard part={part} message={message} />;
    default:
      return null;
  }
}

/** A bot messaging a teammate, shown where it happened; opens their private channel. */
function Exchange({ tool, from }: { tool: ToolPart; from?: Bot }) {
  const to = useStore((s) => exchangeTarget(tool, s.bots));
  const threads = useStore((s) => s.threads);
  const openId = useStore((s) => s.openThreadId);
  if (!to) return null;
  const found = from && threads.find((t) => t.kind === "backchannel" && t.memberIds.includes(from.id) && t.memberIds.includes(to.id));
  const channel = found && found.id !== openId ? found : undefined;
  const live = tool.status === "running";
  return (
    <button
      aria-label={`Exchange with ${to.name}`}
      title={tool.summary.slice(to.name.length + 2)}
      disabled={!channel}
      onClick={() => channel && openNestedThread(channel.id)}
      className="flex max-w-full items-center gap-1 self-center rounded-full px-2 py-0.5 text-xs text-muted-foreground transition-colors enabled:hover:bg-muted enabled:hover:text-foreground"
    >
      <span className={cn(live && "shimmer")}>{live ? "Messaging" : "Messaged"}</span>
      <BotAvatar shape={to.shape} color={to.color} size={14} state={live ? "working" : "idle"} />
      <span className="truncate font-medium">
        {to.name}
        {live && "…"}
      </span>
    </button>
  );
}

function RoutineEvent({ tool, name }: { tool: ToolPart; name: string }) {
  const live = tool.status === "running";
  return (
    <p className="flex max-w-full items-center gap-1 self-center px-2 py-0.5 text-xs text-muted-foreground">
      <span className={cn(live && "shimmer")}>{live ? "Creating routine" : "Created routine"}</span>
      <Clock className="size-3.5 flex-none" aria-hidden />
      <span className="truncate font-medium">{name}</span>
    </p>
  );
}

const ACTIVE: BotState[] = ["working", "waiting", "blocked"];

function WorkingStatus({ message, bot, className }: { message: Message; bot?: Bot; className?: string }) {
  const status = useStore((s) => (bot ? s.statuses[bot.id] : undefined));
  const ownStatus = status && status.threadId === message.threadId && ACTIVE.includes(status.state) ? status.text : "";
  const tool = message.parts.findLast((p) => p.type === "tool");
  const text = ownStatus || (tool && workingLabel(tool.name));
  return (
    <div className={cn("flex items-center gap-2 py-1 pl-1 text-sm", className)} role="status">
      {bot && <BotAvatar shape={bot.shape} color={bot.color} size={28} state={text ? "working" : "thinking"} />}
      <span className={text || !bot ? "shimmer truncate" : "sr-only"}>{text || "Thinking…"}</span>
    </div>
  );
}

function ImageGrid({ files }: { files: FilePart[] }) {
  const single = files.length === 1;
  return (
    <div role="group" aria-label="Image attachments" className={cn("grid max-w-[min(88%,20rem)] gap-1 overflow-hidden rounded-3xl", single ? "w-fit" : "w-80 grid-cols-2")}>
      {files.map((file, i) => (
        <Button
          key={i}
          variant="ghost"
          className={cn(
            "h-auto min-w-0 overflow-hidden rounded-none bg-muted p-0 focus-visible:ring-0 focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-ring",
            !single && "aspect-square w-full",
            files.length === 3 && i === 0 && "row-span-2 aspect-auto",
          )}
          aria-label={`File ${file.name}`}
          onClick={() => openModal({ kind: "file", url: `/files/${file.fileId}`, name: file.name })}
        >
          <img src={`/files/${file.fileId}`} alt={file.name} className={single ? "max-h-80 max-w-full object-contain" : "size-full object-cover"} />
        </Button>
      ))}
    </div>
  );
}

export function FileChip({ fileId, name, size }: { fileId: string; name: string; size: number }) {
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot + 1) : "";
  const badge = ext === "md" ? "M↓" : ext.slice(0, 4).toUpperCase() || "FILE";
  return (
    <button
      className="flex w-full max-w-xs items-center gap-3 rounded-2xl border bg-background p-3 text-left transition-colors hover:bg-muted/60"
      aria-label={`File ${name}`}
      onClick={() => openModal({ kind: "file", url: `/files/${fileId}`, name })}
    >
      <span className="grid size-10 flex-none place-items-center rounded-lg bg-red-50 text-[10px] font-bold text-red-600 dark:bg-red-500/15 dark:text-red-400">{badge}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{name}</span>
        <span className="block text-[13px] text-muted-foreground">{formatSize(size)}</span>
      </span>
      <Download className="size-4 flex-none text-muted-foreground" />
    </button>
  );
}

function QuestionCard({
  part,
  index,
  message,
  bots,
  onSelectOther,
}: {
  part: QuestionPart;
  index: number;
  message: Message;
  bots: Bot[];
  onSelectOther?: (messageId: string, index: number) => void;
}) {
  const online = useStore(isConnected);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<number[]>([]);
  const answered = part.answered !== undefined;

  async function answer(input: { option?: number; options?: number[] }) {
    setBusy(true);
    await api.post(`/api/messages/${message.id}/answer`, { partIndex: index, ...input }).finally(() => setBusy(false));
  }

  function choose(option: number, button: HTMLElement) {
    if (isSomethingElse(part.options[option]!)) {
      onSelectOther?.(message.id, index);
      return focusComposer(button);
    }
    if (!part.multi) return void answer({ option });
    setPicked(picked.includes(option) ? picked.filter((i) => i !== option) : [...picked, option]);
  }

  const chosen = chosenOptions(part).map((i) => ({ index: i, text: part.options[i] ?? "", custom: false }));
  if (part.customAnswer) chosen.push({ index: customAnswerIndex(part), text: part.customAnswer, custom: true });

  return (
    <div className="w-full max-w-md rounded-3xl border bg-background p-4" role="group" aria-label={`Question: ${part.question}`}>
      <div className={cn("font-medium", answered && "font-normal text-muted-foreground")}>{part.question}</div>
      {part.multi && <div className="text-sm text-muted-foreground">Choose all that apply</div>}
      {answered ? (
        chosen.length > 0 && (
          <ul className="mt-3 flex flex-col gap-2" aria-label="Your answer">
            {chosen.map((c) => (
              <li key={c.index} className="flex items-start gap-3">
                <LetterBadge index={c.index} on />
                <span className="flex-1 whitespace-pre-wrap">{c.custom ? <AnswerText text={c.text} bots={bots} /> : c.text}</span>
              </li>
            ))}
          </ul>
        )
      ) : (
        <div className="mt-3 flex flex-col gap-1.5">
          {part.options.map((o, i) => {
            const other = isSomethingElse(o);
            const on = picked.includes(i);
            return (
              <button
                key={i}
                disabled={busy || !online}
                aria-pressed={part.multi && !other ? on : undefined}
                className={cn(
                  "flex items-center gap-3 rounded-2xl bg-muted px-3 py-2.5 text-left transition-colors enabled:hover:bg-accent disabled:pointer-events-none disabled:opacity-50",
                  other && "text-muted-foreground",
                )}
                onClick={(e) => choose(i, e.currentTarget)}
              >
                <LetterBadge index={i} on={on} />
                <span className="flex-1">{o}</span>
              </button>
            );
          })}
        </div>
      )}
      {part.multi && !answered && (
        <div className="mt-3 flex justify-end">
          <Button className="rounded-full" disabled={!picked.length || busy || !online} onClick={() => answer({ options: picked })}>
            Done
          </Button>
        </div>
      )}
    </div>
  );
}

function AnswerText({ text, bots }: { text: string; bots: Bot[] }) {
  return (
    <>
      {splitMentions(text, bots).map((p, i) =>
        typeof p === "string" ? (
          <span key={i}>{hideDeleted(p)}</span>
        ) : (
          <MentionChip key={i} bot={p.bot} onClick={() => void openDirect(p.bot.id)} />
        ),
      )}
    </>
  );
}

function LetterBadge({ index, on }: { index: number; on: boolean }) {
  return (
    <span className={cn("grid size-6 flex-none place-items-center rounded-md text-xs font-semibold", on ? "bg-blue-600 text-white dark:bg-blue-500" : "bg-black/8 dark:bg-white/10")}>
      {letterOf(index)}
    </span>
  );
}

function focusComposer(from: HTMLElement) {
  from.closest("[data-thread-id]")?.querySelector<HTMLElement>('[contenteditable][aria-label="Message"]')?.focus();
}

function ApprovalCard({ part }: { part: Extract<MessagePart, { type: "approval" }> }) {
  const online = useStore(isConnected);
  const [busy, setBusy] = useState(false);
  const decide = (decision: "allow" | "deny") => {
    setBusy(true);
    api.post(`/api/approvals/${part.requestId}`, { decision }).catch(() => setBusy(false));
  };
  return (
    <div
      className={cn("w-full max-w-md rounded-3xl border bg-background p-4", !part.decision && "border-amber-300 bg-amber-50/40 dark:border-amber-500/40 dark:bg-amber-500/10")}
      role="group"
      aria-label={`Approval: ${part.tool}`}
    >
      <div className="flex items-center gap-2 text-sm">
        <Zap className="size-4 text-amber-500" />
        <span>
          Wants to use <b>{part.tool}</b>
        </span>
      </div>
      <pre className={cn("mt-2 overflow-auto rounded-xl bg-muted p-3 font-mono text-xs wrap-anywhere whitespace-pre-wrap", part.decision && "max-h-48")}>{part.summary}</pre>
      {part.decision ? (
        <div className={cn("mt-3 text-sm font-medium", part.decision === "allow" ? "text-green-600" : "text-failing")} role="status">
          {part.decision === "allow" ? "Allowed" : "Denied"}
        </div>
      ) : (
        <div className="mt-3 flex justify-end gap-2">
          <Button variant="secondary" className="rounded-full" disabled={busy || !online} onClick={() => decide("deny")}>
            Deny
          </Button>
          <Button className="rounded-full" disabled={busy || !online} onClick={() => decide("allow")}>
            Allow
          </Button>
        </div>
      )}
    </div>
  );
}

const SETTLED = { done: "Handed back", skipped: "Skipped", closed: "Closed" } as const;

function ScreenCard({ part, index, message }: { part: Extract<MessagePart, { type: "screen" }>; index: number; message: Message }) {
  const bot = useStore((s) => s.bots.find((b) => b.id === part.botId));
  const online = useStore(isConnected);
  const [busy, setBusy] = useState(false);
  const pending = !part.outcome;
  const name = bot?.name ?? "A former teammate";
  const surface = part.surface ?? "browser";
  const Icon = surface === "computer" ? Computer : Monitor;
  const settle = (outcome: "done" | "skipped") => {
    setBusy(true);
    settleHandOver(message.id, index, outcome).catch(() => setBusy(false));
  };
  return (
    <div
      className={cn("w-full max-w-md rounded-3xl border bg-background p-4", pending && "border-amber-300 bg-amber-50/40 dark:border-amber-500/40 dark:bg-amber-500/10")}
      role="group"
      aria-label={`${surface === "computer" ? "Computer" : "Screen"}: ${part.reason}`}
    >
      <div className="flex items-center gap-2 text-sm">
        <Icon className="size-4 flex-none" />
        <span className="flex-1 truncate font-medium">
          {name}'s {surface === "computer" ? "computer" : "screen"}
        </span>
        {pending && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700 dark:bg-amber-500/20 dark:text-amber-300">Needs you</span>}
      </div>
      <p className="mt-2">{part.reason}</p>
      {pending && bot && (
        <div className="mt-3">
          <ScreenThumb bot={bot} surface={surface} />
        </div>
      )}
      {pending && bot ? (
        <div className="mt-3 flex items-center gap-2">
          <Button className="rounded-full" disabled={busy || !online} onClick={() => openScreen(bot.id, true, surface)}>
            Take over
          </Button>
          <Button variant="outline" className="rounded-full" disabled={busy || !online} onClick={() => settle("done")}>
            I'm done
          </Button>
          <Button variant="ghost" className="ml-auto rounded-full text-muted-foreground" disabled={busy || !online} onClick={() => settle("skipped")}>
            Skip
          </Button>
        </div>
      ) : (
        <div className="mt-3 text-sm font-medium text-muted-foreground" role="status">
          {SETTLED[part.outcome ?? "closed"]}
        </div>
      )}
    </div>
  );
}

function LimitCard({ part, message }: { part: Extract<MessagePart, { type: "limit" }>; message: Message }) {
  const online = useStore(isConnected);
  const [busy, setBusy] = useState(false);
  const continues = part.auto && !part.ended;
  const settle = () => {
    setBusy(true);
    api.post(`/api/messages/${message.id}/limit`, { action: continues ? "cancel" : "continue" }).finally(() => setBusy(false));
  };
  return (
    <div className="flex w-full max-w-md items-center gap-3 rounded-2xl border bg-background px-3 py-2.5 text-sm" role="group" aria-label="Usage limit">
      <Hourglass className="size-4 flex-none text-muted-foreground" />
      <span className="min-w-0 flex-1" role="status">
        <span className="block font-medium">Reached its usage limit</span>
        <span className="block text-muted-foreground">
          {continues ? "Continues" : "Resets"} at {clockTime(part.until)}
        </span>
      </span>
      {!part.ended && (
        <Button variant={continues ? "ghost" : "outline"} size="sm" className="rounded-full px-3" disabled={busy || !online} onClick={settle}>
          {continues ? "Cancel" : "Continue"}
        </Button>
      )}
    </div>
  );
}

function SecretCard({ part, index, message }: { part: Extract<MessagePart, { type: "secret" }>; index: number; message: Message }) {
  const online = useStore(isConnected);
  const [value, setValue] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const status = part.status ?? "pending";
  const inputId = `secret-${message.id}-${index}`;

  const send = async (body: { value?: string; cancel?: boolean }) => {
    setBusy(true);
    setError("");
    try {
      await api.post(`/api/messages/${message.id}/secret`, { partIndex: index, ...body });
      setValue("");
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  if (status !== "pending") {
    return (
      <div className="flex w-full max-w-md items-center gap-2 rounded-2xl border bg-background px-3 py-2.5 text-sm" role="group" aria-label={`Secret: ${part.name}`}>
        {status === "saved" ? <ShieldCheck className="size-4 flex-none text-green-600" /> : <KeyRound className="size-4 flex-none text-muted-foreground" />}
        <span className="min-w-0 flex-1 truncate" role="status">
          {status === "saved" ? (
            <>
              Saved securely · available as <code className="font-mono text-xs">{part.envKey}</code>
            </>
          ) : (
            <span className="text-muted-foreground">Not added: {part.name}</span>
          )}
        </span>
      </div>
    );
  }

  return (
    <form
      className="w-full max-w-md rounded-3xl border bg-background p-4"
      role="group"
      aria-label={`Secret: ${part.name}`}
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim()) void send({ value });
      }}
    >
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <KeyRound className="size-3.5" />
        Secrets
      </div>
      <div className="mt-3 font-semibold">{part.name}</div>
      {part.description && <p className="mt-0.5 text-sm text-muted-foreground">{part.description}</p>}
      <label htmlFor={inputId} className="mt-4 block font-mono text-xs text-muted-foreground">
        {part.envKey}
      </label>
      <InputGroup className="mt-1.5">
        <InputGroupInput
          id={inputId}
          type={shown ? "text" : "password"}
          autoComplete="off"
          spellCheck={false}
          value={value}
          disabled={busy}
          onChange={(e) => setValue(e.target.value)}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupButton size="icon-xs" aria-label={shown ? "Hide value" : "Show value"} onClick={() => setShown(!shown)}>
            {shown ? <EyeOff /> : <Eye />}
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      {error && (
        <p role="alert" className="mt-2 text-sm text-failing">
          {error}
        </p>
      )}
      <div className="mt-4 flex items-center gap-2">
        <ShieldCheck className="size-3.5 flex-none text-muted-foreground" />
        <span className="flex-1 text-xs text-muted-foreground">Stored on this PC and available to your bot through its environment.</span>
        <Button type="button" variant="ghost" size="sm" className="rounded-full px-2.5 text-muted-foreground" disabled={busy || !online} onClick={() => void send({ cancel: true })}>
          Not now
        </Button>
        <Button type="submit" size="sm" className="rounded-full px-4" disabled={busy || !online || !value.trim()}>
          Submit
        </Button>
      </div>
    </form>
  );
}
