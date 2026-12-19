import { useState, type ComponentPropsWithoutRef } from "react";
import Markdown, { type Components, type ExtraProps } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import { Check, ChevronDown, ChevronRight, Computer, Download, Eye, EyeOff, KeyRound, Monitor, ShieldCheck, Zap } from "lucide-react";
import { hideDeleted, type MdNode, splitMentions, textNodes } from "../../../shared/mentions";
import { cleanDisplayText } from "../../../shared/visuals";
import type { Bot, Message, MessagePart } from "../../../shared/types";
import { api, formatSize, formatTime, isImage } from "../api";
import { isConnected, openDirect, openModal, openNestedThread, openScreen, useStore } from "../store";
import { BotAvatar } from "./BotAvatar";
import { CodeBlock } from "./CodeBlock";
import { ScreenThumb, settleHandOver } from "./Screen";
import { MentionChip } from "./MentionChip";
import { VisualCard } from "./Visual";
import { WebhookDelivery, WebhookSetupCard } from "./Webhook";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

type ToolPart = Extract<MessagePart, { type: "tool" }>;
type FilePart = Extract<MessagePart, { type: "file" }>;

/** The teammate a message_bot call went to, read from its "<Name>: <message>" summary. */
const exchangeTarget = (p: ToolPart, bots: Bot[]) => (/message_bot$/.test(p.name) ? bots.find((b) => p.summary.startsWith(`${b.name}: `)) : undefined);

/** Consecutive images form a grid and tool calls a work log; teammate exchanges stand on their own. */
function groupParts(parts: MessagePart[], bots: Bot[], cleanMarkers: boolean) {
  const out: ({ kind: "images"; files: FilePart[] } | { kind: "tools"; tools: ToolPart[] } | { kind: "part"; part: MessagePart; index: number })[] = [];
  let strippedVisual = false;
  parts.forEach((p, index) => {
    if (p.type === "file" && isImage(p.name)) {
      const last = out[out.length - 1];
      if (last?.kind === "images") last.files.push(p);
      else out.push({ kind: "images", files: [p] });
    } else if (p.type === "tool" && !exchangeTarget(p, bots)) {
      const last = out[out.length - 1];
      if (last?.kind === "tools") last.tools.push(p);
      else out.push({ kind: "tools", tools: [p] });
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

export function MessageList({ messages, bots, multi }: { messages: Message[]; bots: Bot[]; multi: boolean }) {
  return (
    <>
      {messages.map((m, i) => {
        const prev = messages[i - 1];
        const showAuthor = m.author === "bot" && (multi || prev?.author !== "bot" || prev.botId !== m.botId);
        const gap = prev && (prev.author !== m.author || prev.botId !== m.botId);
        return <MessageView key={m.id} m={m} bots={bots} showAuthor={showAuthor && multi} gap={!!gap} />;
      })}
    </>
  );
}

function MessageView({ m, bots, showAuthor, gap }: { m: Message; bots: Bot[]; showAuthor: boolean; gap: boolean }) {
  if (m.author === "system") {
    return (
      <p className="mx-auto w-full max-w-3xl py-1 text-center text-[13px] text-muted-foreground">
        {m.parts.map((p) => (p.type === "text" ? p.text.split("\n")[0] : "")).join(" ")}
      </p>
    );
  }
  const mine = m.author === "user";
  const bot = bots.find((b) => b.id === m.botId);
  const { groups, strippedVisual } = groupParts(m.parts, bots, !mine);
  const empty = groups.length === 0;
  const hasWide = groups.some((g) => g.kind === "part" && g.part.type === "html" && g.part.wide);
  return (
    <div
      className={cn(
        "flex w-full flex-col gap-1.5 animate-in fade-in-0 slide-in-from-bottom-1",
        !hasWide && "mx-auto max-w-3xl",
        !hasWide && (mine ? "items-end" : "items-start"),
        gap && "mt-3",
      )}
      data-author={mine ? "user" : (bot?.name ?? "bot")}
      data-status={m.status}
    >
      {showAuthor && bot && (
        <div className={cn("flex items-center gap-1.5 text-[13px] font-semibold", hasWide ? "mx-auto w-full max-w-3xl pl-1" : "ml-1")}>
          <BotAvatar shape={bot.shape} color={bot.color} size={20} />
          <span>{bot.name}</span>
          <time className="font-normal text-muted-foreground">{formatTime(m.createdAt)}</time>
        </div>
      )}
      {groups.map((g, i) => {
        const key = g.kind === "part" && g.part.type === "html" ? `html-${g.part.fileId}` : i;
        const isWide = g.kind === "part" && g.part.type === "html" && g.part.wide;
        const node =
          g.kind === "images" ? (
            <ImageGrid files={g.files} />
          ) : g.kind === "tools" ? (
            <WorkLog tools={g.tools} live={m.status === "streaming" && i === groups.length - 1} bot={bot} />
          ) : (
            <Part part={g.part} index={g.index} message={m} bot={bot} bots={bots} error={m.status === "error" && i === groups.length - 1} />
          );
        if (!hasWide) return <div key={key} className={cn("flex w-full flex-col", mine ? "items-end" : "items-start")}>{node}</div>;
        if (isWide) return <div key={key} className="mx-auto w-full max-w-5xl">{node}</div>;
        return <div key={key} className={cn("mx-auto flex w-full max-w-3xl flex-col", mine ? "items-end" : "items-start")}>{node}</div>;
      })}
      {m.status !== "streaming" && empty && strippedVisual && (
        <div className={cn("rounded-2xl border bg-background px-4 py-3 text-sm text-muted-foreground", hasWide && "mx-auto w-full max-w-3xl")} role="status">
          This visual isn't available.
        </div>
      )}
      {m.status === "streaming" && empty && (
        <div className={cn("rounded-3xl bg-bubble px-[18px] py-4 text-muted-foreground", hasWide && "mx-auto w-full max-w-3xl")}>
          <span className="typing">
            <i />
            <i />
            <i />
          </span>
        </div>
      )}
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

function Part({ part, index, message, bot, bots, error }: { part: MessagePart; index: number; message: Message; bot?: Bot; bots: Bot[]; error: boolean }) {
  switch (part.type) {
    case "text": {
      const mine = message.author === "user";
      return (
        <div
          className={cn(
            "bubble max-w-[88%] rounded-3xl px-[18px] py-3 text-base leading-[1.45] wrap-anywhere",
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
      );
    }
    case "tool":
      return <Exchange tool={part} from={bot} />;
    case "file":
      return <FileChip fileId={part.fileId} name={part.name} size={part.size} />;
    case "html":
      return <VisualCard fileId={part.fileId} title={part.title} wide={part.wide} />;
    case "question":
      return <QuestionCard part={part} index={index} message={message} />;
    case "approval":
      return <ApprovalCard part={part} />;
    case "screen":
      return <ScreenCard part={part} index={index} message={message} />;
    case "webhook":
      return <WebhookDelivery part={part} />;
    case "webhook-setup":
      return <WebhookSetupCard threadId={message.threadId} />;
    case "secret":
      return <SecretCard part={part} index={index} message={message} />;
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
  const text = tool.summary.slice(to.name.length + 2);
  const found = from && threads.find((t) => t.kind === "backchannel" && t.memberIds.includes(from.id) && t.memberIds.includes(to.id));
  const channel = found && found.id !== openId ? found : undefined;
  const live = tool.status === "running";
  const who = to.name;
  return (
    <button
      aria-label={`Exchange with ${who}`}
      disabled={!channel}
      onClick={() => channel && openNestedThread(channel.id)}
      className="flex w-full max-w-[88%] items-center gap-3 rounded-2xl border bg-background px-3 py-2.5 text-left transition-colors hover:bg-muted/60 disabled:cursor-default md:max-w-md"
    >
      <span className="flex flex-none -space-x-2">
        {from && <BotAvatar shape={from.shape} color={from.color} size={28} />}
        <BotAvatar shape={to.shape} color={to.color} size={28} state={live ? "working" : "idle"} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{live ? `Talking with ${who}…` : `Talked with ${who}`}</span>
        <span className="block truncate text-[13px] text-muted-foreground">{text}</span>
      </span>
      {channel && <ChevronRight className="size-4 flex-none text-muted-foreground" />}
    </button>
  );
}

function WorkLog({ tools, live, bot }: { tools: ToolPart[]; live: boolean; bot?: Bot }) {
  const [open, setOpen] = useState(false);
  const [peek, setPeek] = useState(false);
  const current = tools.find((t) => t.status === "running") ?? tools[tools.length - 1];
  const errors = tools.filter((t) => t.status === "error").length;
  return (
    <div className="max-w-[88%] text-[13px] text-muted-foreground" role="group" aria-label="Work log">
      <TooltipProvider>
        <Tooltip open={live && peek} onOpenChange={setPeek}>
          <TooltipTrigger asChild>
            <button className="flex max-w-full items-center gap-2 rounded-full py-1 pr-2 pl-1 hover:bg-muted" aria-expanded={open} onClick={() => setOpen(!open)}>
              {bot && <BotAvatar shape={bot.shape} color={bot.color} size={20} state={live ? "working" : "idle"} />}
              <span className="truncate">
                {tools.length} step{tools.length > 1 ? "s" : ""}
                {errors > 0 && (
                  <>
                    {" · "}
                    <span className="text-failing">{errors} failed</span>
                  </>
                )}
              </span>
              <ChevronDown className={cn("size-3.5 flex-none transition-transform", !open && "-rotate-90")} />
            </button>
          </TooltipTrigger>
          <TooltipContent side="top" align="start" className="max-w-80">
            {current?.name} <span className="opacity-60">{current?.summary}</span>
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
      {open && (
        <ol className="mt-1 flex flex-col gap-1 pl-8">
          {tools.map((t) => {
            const shimmer = live && t.status === "running";
            return (
              <li key={t.id} className={cn("flex min-w-0 gap-1.5 leading-5", shimmer && "shimmer", t.status === "error" && "text-failing")}>
                <span className={cn("flex-none", !shimmer && t.status !== "error" && "text-foreground")}>{t.name}</span>
                <span className="truncate">{t.summary}</span>
              </li>
            );
          })}
        </ol>
      )}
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

function QuestionCard({ part, index, message }: { part: Extract<MessagePart, { type: "question" }>; index: number; message: Message }) {
  const online = useStore(isConnected);
  const [busy, setBusy] = useState(false);
  const answered = part.answered !== undefined;
  return (
    <div className="w-full max-w-md rounded-3xl border bg-background p-4" role="group" aria-label={`Question: ${part.question}`}>
      <div className="mb-3 font-medium">{part.question}</div>
      <div className="flex flex-col gap-1.5">
        {part.options.map((o, i) => (
          <button
            key={i}
            disabled={answered || busy || !online}
            className={cn(
              "flex items-center gap-3 rounded-2xl bg-muted px-3 py-2.5 text-left transition-colors enabled:hover:bg-accent disabled:pointer-events-none disabled:opacity-50",
              answered && part.answered === i && "bg-foreground text-background",
            )}
            onClick={async () => {
              setBusy(true);
              await api.post(`/api/messages/${message.id}/answer`, { partIndex: index, option: i }).finally(() => setBusy(false));
            }}
          >
            <span className="grid size-6 flex-none place-items-center rounded-full bg-black/8 text-xs font-semibold dark:bg-white/10">{String.fromCharCode(65 + i)}</span>
            <span className="flex-1">{o}</span>
            {part.answered === i && <Check className="size-4" />}
          </button>
        ))}
      </div>
    </div>
  );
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
      <pre className="mt-2 max-h-48 overflow-auto rounded-xl bg-muted p-3 font-mono text-xs whitespace-pre-wrap">{part.summary}</pre>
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
