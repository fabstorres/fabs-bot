import type { ComponentProps, ReactNode } from "react";
import { Gauge, PanelLeft, Plug, Plus, Search, Settings, Star } from "lucide-react";
import type { Bot, Thread } from "../../../shared/types";
import { formatTime } from "../api";
import { useWide } from "../hooks";
import { openDirect, openLimits, openNestedThread, openSettings, openSettingsSection, openThread, startCreating, threadTitle, toggleSidebar, useStore } from "../store";
import { AvatarStack, BotAvatar, LiveAvatar } from "./BotAvatar";
import { PcMenu } from "./PcMenu";
import { pluginLogoSrc } from "./PluginIcon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { WindowControls } from "./WindowControls";
import { cn } from "@/lib/utils";

type Row = { kind: "bot"; bot: Bot; threads: Thread[]; pending?: Thread; at: number } | { kind: "group"; thread: Thread; at: number };
type BotRowData = Extract<Row, { kind: "bot" }>;
type Flag = "needs" | "unread" | null;

const isDirectWith = (t: Thread, botId: string) => t.kind === "direct" && t.memberIds.length === 1 && t.memberIds[0] === botId;

/**
 * One row per bot (its direct chats rolled up) plus one per group chat, most recent first.
 * Backchannels have no row, so a question waiting in one is surfaced on both bots' rows.
 */
function useRows(filter: string): Row[] {
  const bots = useStore((s) => s.bots);
  const threads = useStore((s) => s.threads);
  const search = filter.trim().toLowerCase();
  const rows: Row[] = [
    ...bots.map((bot) => {
      const mine = threads.filter((t) => isDirectWith(t, bot.id));
      const pending = threads.find((t) => t.needsYou && t.memberIds.includes(bot.id) && (t.kind === "backchannel" || isDirectWith(t, bot.id)));
      return { kind: "bot" as const, bot, threads: mine, pending, at: Math.max(mine[0]?.updatedAt ?? bot.createdAt, pending?.updatedAt ?? 0) };
    }),
    ...threads.filter((t) => t.kind === "group").map((thread) => ({ kind: "group" as const, thread, at: thread.updatedAt })),
  ];
  return rows
    .filter((r) => {
      if (!search) return true;
      const text = r.kind === "bot" ? `${r.bot.name} ${r.bot.label} ${r.bot.role} ${r.threads[0]?.preview ?? ""}` : `${threadTitle(r.thread, bots)} ${r.thread.preview}`;
      return text.toLowerCase().includes(search);
    })
    .sort((a, b) => b.at - a.at);
}

export function Sidebar() {
  const bots = useStore((s) => s.bots);
  const creating = useStore((s) => s.creating);
  const search = useStore((s) => s.search);
  const collapsed = useStore((s) => s.sidebarCollapsed);
  const wide = useWide();
  const rail = collapsed && wide;
  const rows = useRows(rail ? "" : search);
  const lead = search && !rail ? undefined : rows.find((r): r is BotRowData => r.kind === "bot" && r.bot.isTeamLead);

  if (rail) return <Rail rows={rows} lead={lead} />;

  return (
    <aside aria-label="Bots" className="flex h-full w-full flex-col bg-sidebar md:w-80 md:border-r md:border-sidebar-border">
      <header className="window-drag traffic-lights-space flex items-center gap-1 px-4 pt-4 pb-2">
        <WindowControls />
        <Button
          id="sidebar-toggle"
          variant="ghost"
          size="icon"
          className="hidden rounded-full md:inline-flex"
          onClick={toggleSidebar}
          aria-label="Collapse sidebar"
          aria-expanded
          title="Collapse sidebar"
        >
          <PanelLeft className="size-5" />
        </Button>
        <h1 className="flex-1 text-lg font-semibold tracking-tight md:sr-only [[data-title-bar]_&]:sr-only">Fabs Bot</h1>
        <Button id="open-limits" variant="ghost" size="icon" className="ml-auto rounded-full" onClick={openLimits} aria-label="Limits" title="Limits">
          <Gauge className="size-5" />
        </Button>
        <Button variant="ghost" size="icon" className="rounded-full" onClick={startCreating} aria-label="New bot" title="New bot">
          <Plus className="size-5" />
        </Button>
      </header>
      {bots.length > 0 && (
        <label className="mx-3 mb-2 flex items-center gap-2 rounded-xl bg-black/5 px-3 py-2 text-muted-foreground transition-[color,box-shadow] focus-within:bg-black/7 focus-within:ring-[3px] focus-within:ring-ring/50 dark:bg-input/40 dark:inset-ring dark:inset-ring-input dark:focus-within:bg-input/60">
          <Search className="size-4" />
          <input
            value={search}
            placeholder="Search"
            aria-label="Search bots"
            className="min-w-0 flex-1 bg-transparent text-[15px] text-foreground outline-none placeholder:text-muted-foreground"
            onChange={(e) => useStore.setState({ search: e.target.value })}
          />
        </label>
      )}
      {lead && <LeadSpot bot={lead.bot} threads={lead.threads} pending={lead.pending} />}
      {bots.length > 0 && !search && <Favorites bots={bots.filter((b) => !b.isTeamLead).slice(0, 3)} />}

      <nav aria-label="Chats" className="flex-1 overflow-y-auto px-2 pb-2">
        {bots.length === 0 && (
          <>
            <div className="flex items-center gap-3 rounded-2xl bg-sidebar-accent px-3 py-3">
              <BotAvatar shape="blob" color="#1478FF" size={44} />
              <span className="font-medium">Create your first Bot</span>
            </div>
            <p className="mt-24 text-center text-muted-foreground">No chats yet</p>
          </>
        )}
        {creating && bots.length > 0 && (
          <div className="flex items-center gap-3 rounded-2xl bg-sidebar-accent px-3 py-3">
            <BotAvatar shape="blob" color="#CFCFCA" size={44} />
            <span className="font-medium">New Bot</span>
          </div>
        )}
        {rows.map((r) =>
          r === lead ? null : r.kind === "bot" ? (
            <BotRow key={r.bot.id} bot={r.bot} threads={r.threads} pending={r.pending} />
          ) : (
            <GroupRow key={r.thread.id} thread={r.thread} />
          ),
        )}
        {search && rows.length === 0 && <p className="mt-10 text-center text-sm text-muted-foreground">Nothing matches "{search}".</p>}
      </nav>
      <footer className="flex items-center gap-1 px-3 pt-2 pb-[max(12px,env(safe-area-inset-bottom))]">
        <PcMenu />
        <Button variant="outline" className="ml-auto h-9 shrink-0 gap-2 rounded-full px-3" onClick={() => openSettings("plugins")}>
          Connect apps
          <span className="flex gap-0.5">
            {["gmail", "gcal"].map((logo) => (
              <img key={logo} src={pluginLogoSrc(logo)} alt="" className="size-3.5" />
            ))}
          </span>
        </Button>
        <Button id="open-settings" variant="ghost" size="icon" className="rounded-full" onClick={() => openSettings()} aria-label="Settings" title="Settings">
          <Settings className="size-5" />
        </Button>
      </footer>
    </aside>
  );
}

/** Phone only: the first few bots as big tappable faces, like the Grok Bot home. */
function Favorites({ bots }: { bots: Bot[] }) {
  return (
    <div className="flex justify-around px-4 pt-2 pb-4 md:hidden">
      {bots.map((b) => (
        <button key={b.id} className="flex w-24 flex-col items-center gap-1.5" onClick={() => void openDirect(b.id)} aria-label={`Open ${b.name}`}>
          <LiveAvatar bot={b} size={68} />
          <span className="w-full truncate text-center text-[13px] text-muted-foreground">{b.name}</span>
        </button>
      ))}
    </div>
  );
}

function LeadSpot({ bot, threads, pending }: { bot: Bot; threads: Thread[]; pending?: Thread }) {
  const { active, flag, note, open } = useBotRow(bot, threads, pending);
  return (
    <div role="group" aria-label="Team lead" className="px-2 pb-2">
      <button
        aria-label={`Bot ${bot.name}`}
        aria-current={active ? "page" : undefined}
        onClick={open}
        className={cn(
          "flex w-full flex-col items-center gap-1.5 rounded-2xl px-3 pt-3 pb-2.5 transition-colors hover:bg-sidebar-accent/60",
          active && "bg-sidebar-accent hover:bg-sidebar-accent",
        )}
      >
        <span className="relative">
          <LiveAvatar bot={bot} size={64} />
          <span
            className={cn("absolute -right-1 -bottom-1 grid size-6 place-items-center rounded-full bg-amber-500 ring-2", active ? "ring-sidebar-accent" : "ring-sidebar")}
            title="Team lead"
          >
            <Star className="size-3.5 fill-white text-white" />
          </span>
        </span>
        <span className="flex max-w-full items-center gap-1.5">
          <span className="truncate font-semibold">{bot.name}</span>
          {flag && <FlagDot flag={flag} />}
        </span>
        {note && <span className="max-w-full truncate text-sm text-muted-foreground">{note}</span>}
      </button>
    </div>
  );
}

function FlagDot({ flag, className }: { flag: "needs" | "unread"; className?: string }) {
  return (
    <span
      className={cn("size-2.5 flex-none rounded-full", flag === "needs" ? "bg-waiting" : "bg-blue-500", className)}
      role="img"
      aria-label={flag === "needs" ? "Needs you" : "Unread"}
    />
  );
}

function RowShell({
  active,
  label,
  onClick,
  avatar,
  title,
  tag,
  time,
  preview,
  flag,
  threadId,
}: {
  active: boolean;
  label: string;
  onClick(): void;
  avatar: ReactNode;
  title: string;
  tag?: string;
  time: string;
  preview: ReactNode;
  flag: Flag;
  threadId?: string;
}) {
  return (
    <button
      aria-label={label}
      aria-current={active ? "page" : undefined}
      data-thread-id={threadId}
      onClick={onClick}
      className={cn("flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition-colors hover:bg-sidebar-accent/60", active && "bg-sidebar-accent hover:bg-sidebar-accent")}
    >
      {avatar}
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
            <span className="max-w-full flex-none truncate font-semibold">{title}</span>
            {tag && (
              <Badge variant="secondary" className="block min-w-0 truncate rounded-md px-1.5 font-normal text-muted-foreground">
                {tag}
              </Badge>
            )}
          </span>
          <span className="flex-none text-[13px] text-muted-foreground">{time}</span>
        </span>
        <span className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">{preview}</span>
          {flag && <FlagDot flag={flag} />}
        </span>
      </span>
    </button>
  );
}

function useBotRow(bot: Bot, threads: Thread[], pending?: Thread) {
  const status = useStore((s) => s.statuses[bot.id]);
  const current = useStore((s) => s.threads.find((t) => t.id === s.openThreadId));
  const bots = useStore((s) => s.bots);
  const busy = status && status.state !== "idle" && status.text;
  const note = busy ? (
    <span className={status.state === "blocked" ? "text-amber-600" : undefined}>{status.text}</span>
  ) : pending?.kind === "backchannel" ? (
    <span className="text-amber-600">Waiting for you in {threadTitle(pending, bots)}</span>
  ) : null;
  const flag: Flag = pending ? "needs" : threads.some((t) => t.unread > 0) ? "unread" : null;
  const open = () => {
    if (pending?.kind === "backchannel") openNestedThread(pending.id);
    else if (pending) openThread(pending.id);
    else void openDirect(bot.id);
  };
  return { active: !!current && isDirectWith(current, bot.id), flag, note, open };
}

function BotRow({ bot, threads, pending }: { bot: Bot; threads: Thread[]; pending?: Thread }) {
  const { active, flag, note, open } = useBotRow(bot, threads, pending);
  const latest = threads[0];
  return (
    <RowShell
      label={`Bot ${bot.name}`}
      active={active}
      onClick={open}
      avatar={<LiveAvatar bot={bot} size={44} />}
      title={bot.name}
      tag={bot.label}
      time={latest ? formatTime(latest.updatedAt) : ""}
      preview={note ?? (latest?.preview || bot.role)}
      flag={flag}
    />
  );
}

function GroupRow({ thread }: { thread: Thread }) {
  const bots = useStore((s) => s.bots);
  const openId = useStore((s) => s.openThreadId);
  const members = thread.memberIds.map((id) => bots.find((b) => b.id === id)).filter((b): b is Bot => !!b);
  return (
    <RowShell
      label={`Thread: ${threadTitle(thread, bots)}`}
      threadId={thread.id}
      active={openId === thread.id}
      onClick={() => openThread(thread.id)}
      avatar={<AvatarStack bots={members} size={44} />}
      title={threadTitle(thread, bots)}
      time={formatTime(thread.updatedAt)}
      preview={thread.preview}
      flag={thread.needsYou ? "needs" : thread.unread > 0 ? "unread" : null}
    />
  );
}

function Rail({ rows, lead }: { rows: Row[]; lead?: BotRowData }) {
  return (
    <TooltipProvider delayDuration={150}>
      <aside aria-label="Bots" className="flex h-full w-[72px] flex-col items-center border-r border-sidebar-border bg-sidebar">
        <header className="window-drag flex w-full flex-col items-center gap-1 pt-4 pb-2 [[data-title-bar=darwin]_&]:pt-12">
          <WindowControls className="flex-col" />
          <RailButton id="sidebar-toggle" label="Expand sidebar" aria-expanded={false} onClick={toggleSidebar}>
            <PanelLeft className="size-5" />
          </RailButton>
        </header>
        {lead && (
          <div role="group" aria-label="Team lead" className="border-b border-sidebar-border pb-2">
            <BotRailItem bot={lead.bot} threads={lead.threads} pending={lead.pending} lead />
          </div>
        )}
        <nav aria-label="Chats" className="flex w-full flex-1 flex-col items-center gap-1 overflow-y-auto py-2">
          {rows.map((r) =>
            r === lead ? null : r.kind === "bot" ? (
              <BotRailItem key={r.bot.id} bot={r.bot} threads={r.threads} pending={r.pending} />
            ) : (
              <GroupRailItem key={r.thread.id} thread={r.thread} />
            ),
          )}
        </nav>
        <footer className="flex flex-col items-center gap-1 pt-2 pb-[max(12px,env(safe-area-inset-bottom))]">
          <RailButton label="New bot" onClick={startCreating}>
            <Plus className="size-5" />
          </RailButton>
          <RailButton label="Plugins" onClick={() => openSettingsSection("plugins")}>
            <Plug className="size-5" />
          </RailButton>
          <RailButton id="open-limits" label="Limits" onClick={openLimits}>
            <Gauge className="size-5" />
          </RailButton>
          <PcMenu compact />
          <RailButton id="open-settings" label="Settings" onClick={() => openSettings()}>
            <Settings className="size-5" />
          </RailButton>
        </footer>
      </aside>
    </TooltipProvider>
  );
}

function RailButton({ label, children, ...props }: { label: string } & ComponentProps<typeof Button>) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon" className="rounded-full" aria-label={label} {...props}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={8}>
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

function RailItem({
  label,
  active,
  onClick,
  avatar,
  icon,
  title,
  preview,
  flag,
  threadId,
}: {
  label: string;
  active: boolean;
  onClick(): void;
  avatar: ReactNode;
  icon: ReactNode;
  title: string;
  preview: ReactNode;
  flag: Flag;
  threadId?: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          aria-label={label}
          aria-current={active ? "page" : undefined}
          data-thread-id={threadId}
          onClick={onClick}
          className={cn("relative grid size-14 flex-none place-items-center rounded-2xl transition-colors hover:bg-sidebar-accent/60", active && "bg-sidebar-accent hover:bg-sidebar-accent")}
        >
          {avatar}
          {flag && <FlagDot flag={flag} className={cn("absolute top-1.5 right-1.5 ring-2", active ? "ring-sidebar-accent" : "ring-sidebar")} />}
        </button>
      </TooltipTrigger>
      <TooltipContent
        side="right"
        sideOffset={8}
        className="flex max-w-64 flex-col gap-0.5 rounded-xl border bg-popover px-3 py-2 text-left text-sm text-popover-foreground shadow-md [&>span:last-child]:hidden"
      >
        <span className="flex min-w-0 items-center gap-1.5 font-semibold">
          {icon}
          <span className="truncate">{title}</span>
        </span>
        <span className="truncate text-muted-foreground">{preview}</span>
      </TooltipContent>
    </Tooltip>
  );
}

function BotRailItem({ bot, threads, pending, lead = false }: { bot: Bot; threads: Thread[]; pending?: Thread; lead?: boolean }) {
  const { active, flag, note, open } = useBotRow(bot, threads, pending);
  const avatar = lead ? (
    <span className="relative">
      <LiveAvatar bot={bot} size={40} />
      <span className={cn("absolute -right-1 -bottom-1 grid size-4 place-items-center rounded-full bg-amber-500 ring-2", active ? "ring-sidebar-accent" : "ring-sidebar")}>
        <Star className="size-2.5 fill-white text-white" />
      </span>
    </span>
  ) : (
    <LiveAvatar bot={bot} size={40} />
  );
  return (
    <RailItem
      label={`Bot ${bot.name}`}
      active={active}
      onClick={open}
      avatar={avatar}
      icon={<BotAvatar shape={bot.shape} color={bot.color} size={16} />}
      title={bot.name}
      preview={note ?? (threads[0]?.preview || "No messages yet")}
      flag={flag}
    />
  );
}

function GroupRailItem({ thread }: { thread: Thread }) {
  const bots = useStore((s) => s.bots);
  const openId = useStore((s) => s.openThreadId);
  const members = thread.memberIds.map((id) => bots.find((b) => b.id === id)).filter((b): b is Bot => !!b);
  return (
    <RailItem
      label={`Thread: ${threadTitle(thread, bots)}`}
      threadId={thread.id}
      active={openId === thread.id}
      onClick={() => openThread(thread.id)}
      avatar={<AvatarStack bots={members} size={40} />}
      icon={<AvatarStack bots={members} size={16} />}
      title={threadTitle(thread, bots)}
      preview={thread.preview || "No messages yet"}
      flag={thread.needsYou ? "needs" : thread.unread > 0 ? "unread" : null}
    />
  );
}
