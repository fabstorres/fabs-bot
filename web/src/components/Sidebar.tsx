import { useState, type ComponentProps, type ReactNode } from "react";
import { Bell, BellDot, Copy, Gauge, PanelLeft, Pin, PinOff, Plug, Plus, Search, Settings, Star, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { Bot, Thread } from "../../../shared/types";
import { api, formatTime } from "../api";
import { useWide } from "../hooks";
import {
  focusChat,
  isDirectWith,
  markUnread,
  openDirect,
  openLimits,
  openNestedThread,
  openSettings,
  openSettingsSection,
  openThread,
  setPinned,
  startCreating,
  threadTitle,
  toggleSidebar,
  useStore,
} from "../store";
import { AvatarStack, BotAvatar, LiveAvatar } from "./BotAvatar";
import { copyToClipboard } from "./CodeBlock";
import { DeleteBot, DeleteThread } from "./DeleteDialogs";
import { PcMenu } from "./PcMenu";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/context-menu";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { WindowControls } from "./WindowControls";
import { cn } from "@/lib/utils";

type Row = { kind: "bot"; bot: Bot; threads: Thread[]; pending?: Thread; at: number } | { kind: "group"; thread: Thread; at: number };
type Flag = "needs" | "unread" | null;

const rowId = (r: Row) => (r.kind === "bot" ? r.bot.id : r.thread.id);
const isLead = (r: Row) => r.kind === "bot" && r.bot.isTeamLead;
const leadGroup = (bot: Bot) => (bot.isTeamLead ? { role: "group", "aria-label": "Team lead" } : {});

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
  const pins = useStore((s) => s.pins);
  const collapsed = useStore((s) => s.sidebarCollapsed);
  const wide = useWide();
  const rail = collapsed && wide;
  const rows = useRows(rail ? "" : search);
  const pinned = search && !rail ? [] : [...rows.filter(isLead), ...pins.flatMap((id) => rows.find((r) => rowId(r) === id && !isLead(r)) ?? [])];
  const rest = rows.filter((r) => !pinned.includes(r));

  if (rail) return <Rail pinned={pinned} rest={rest} />;

  return (
    <aside aria-label="Bots" className="flex h-full w-full flex-col bg-sidebar md:w-80 md:border-r md:border-sidebar-border">
      <header className="window-drag traffic-lights-space flex items-center gap-1 px-4 pt-4 pb-2">
        <WindowControls />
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
      <div className="flex min-h-0 flex-1 flex-col">
        {pinned.length > 0 && (
          <div
            role="group"
            aria-label="Pinned"
            className={cn("grid max-h-1/2 flex-none gap-1 overflow-y-auto px-2 pb-2", pinned.length === 1 ? "grid-cols-1" : pinned.length === 2 ? "grid-cols-[6rem_6rem] justify-center" : "grid-cols-3")}
          >
            {pinned.map((r) => (
              <RowMenu key={rowId(r)} row={r}>
                {r.kind === "bot" ? <BotTile bot={r.bot} threads={r.threads} pending={r.pending} alone={pinned.length === 1} /> : <GroupTile thread={r.thread} />}
              </RowMenu>
            ))}
          </div>
        )}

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
          {rest.map((r) => (
            <RowMenu key={rowId(r)} row={r}>
              {r.kind === "bot" ? <BotRow bot={r.bot} threads={r.threads} pending={r.pending} /> : <GroupRow thread={r.thread} />}
            </RowMenu>
          ))}
          {search && rows.length === 0 && <p className="mt-10 text-center text-sm text-muted-foreground">Nothing matches "{search}".</p>}
        </nav>
      </div>
      <footer className="flex items-center gap-1 px-3 pt-2 pb-[max(12px,env(safe-area-inset-bottom))]">
        <PcMenu />
        <Button id="open-settings" variant="ghost" size="icon" className="ml-auto rounded-full" onClick={() => openSettings()} aria-label="Settings" title="Settings">
          <Settings className="size-5" />
        </Button>
      </footer>
    </aside>
  );
}

export function SidebarToggle() {
  const collapsed = useStore((s) => s.sidebarCollapsed);
  const label = collapsed ? "Expand sidebar" : "Collapse sidebar";
  return (
    <Button
      id="sidebar-toggle"
      variant="ghost"
      size="icon"
      className="hidden shrink-0 rounded-full md:inline-flex"
      onClick={toggleSidebar}
      aria-label={label}
      aria-expanded={!collapsed}
      title={label}
    >
      <PanelLeft className="size-5" />
    </Button>
  );
}

function RowMenu({ row, children }: { row: Row; children: ReactNode }) {
  const id = rowId(row);
  const pinned = useStore((s) => s.pins.includes(id));
  const [deleting, setDeleting] = useState(false);
  const threads = row.kind === "bot" ? row.threads : [row.thread];
  const unread = threads.filter((t) => t.unread > 0);
  const latest = threads[0];
  const run = (action: Promise<unknown>) => void action.catch((e: Error) => toast.error("Couldn't update this chat", { description: e.message }));
  const closing = { onClose: () => setDeleting(false), onClosed: () => focusChat(id) };

  async function copyId(threadId: string) {
    if (await copyToClipboard(threadId)) toast.success("Conversation ID copied");
    else toast.error("Couldn't copy the conversation ID");
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger id={`chat-${id}`} className="contents select-none">
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent className="w-56" aria-label="Chat menu">
        {!isLead(row) && (
          <ContextMenuItem onSelect={() => run(setPinned(id, !pinned))}>
            {pinned ? <PinOff /> : <Pin />} {pinned ? "Unpin" : "Pin"}
          </ContextMenuItem>
        )}
        {latest && (
          <>
            {unread.length > 0 ? (
              <ContextMenuItem onSelect={() => run(Promise.all(unread.map((t) => api.post(`/api/threads/${t.id}/read`))))}>
                <Bell /> Mark as read
              </ContextMenuItem>
            ) : (
              <ContextMenuItem onSelect={() => run(markUnread(latest.id))}>
                <BellDot /> Mark as unread
              </ContextMenuItem>
            )}
            <ContextMenuSeparator />
            <ContextMenuItem onSelect={() => run(copyId(latest.id))}>
              <Copy /> Copy conversation ID
            </ContextMenuItem>
          </>
        )}
        {(latest || !isLead(row)) && <ContextMenuSeparator />}
        <ContextMenuItem variant="destructive" onSelect={() => setDeleting(true)}>
          <Trash2 /> Delete
        </ContextMenuItem>
      </ContextMenuContent>
      {deleting && (row.kind === "bot" ? <DeleteBot bot={row.bot} {...closing} /> : <DeleteThread thread={row.thread} {...closing} />)}
    </ContextMenu>
  );
}

function PinnedTile({
  label,
  active,
  onClick,
  avatar,
  title,
  note,
  flag,
  threadId,
}: {
  label: string;
  active: boolean;
  onClick(): void;
  avatar: ReactNode;
  title: string;
  note?: ReactNode;
  flag: Flag;
  threadId?: string;
}) {
  return (
    <button
      aria-label={label}
      aria-current={active ? "page" : undefined}
      data-thread-id={threadId}
      onClick={onClick}
      className={cn("flex w-full min-w-0 flex-col items-center gap-1.5 rounded-2xl px-1 pt-3 pb-2 transition-colors hover:bg-sidebar-accent/60", active && "bg-sidebar-accent hover:bg-sidebar-accent")}
    >
      <span className="relative flex">
        {avatar}
        {flag && <FlagDot flag={flag} className={cn("absolute top-0 right-0 ring-2", active ? "ring-sidebar-accent" : "ring-sidebar")} />}
      </span>
      <span className="max-w-full truncate text-[13px] font-medium">{title}</span>
      {note && <span className="max-w-full truncate text-sm text-muted-foreground">{note}</span>}
    </button>
  );
}

function BotTile({ bot, threads, pending, alone }: { bot: Bot; threads: Thread[]; pending?: Thread; alone: boolean }) {
  const { active, flag, note, open } = useBotRow(bot, threads, pending);
  return (
    <div {...leadGroup(bot)}>
      <PinnedTile
        label={`Bot ${bot.name}`}
        active={active}
        onClick={open}
        avatar={
          <>
            <LiveAvatar bot={bot} size={60} />
            {bot.isTeamLead && (
              <span
                className={cn("absolute -right-1 -bottom-1 grid size-6 place-items-center rounded-full bg-amber-500 ring-2", active ? "ring-sidebar-accent" : "ring-sidebar")}
                title="Team lead"
              >
                <Star className="size-3.5 fill-white text-white" />
              </span>
            )}
          </>
        }
        title={bot.name}
        note={alone && note}
        flag={flag}
      />
    </div>
  );
}

function GroupTile({ thread }: { thread: Thread }) {
  const { members, title, active, flag } = useGroupRow(thread);
  return (
    <PinnedTile
      label={`Thread: ${title}`}
      threadId={thread.id}
      active={active}
      onClick={() => openThread(thread.id)}
      avatar={<AvatarStack bots={members} size={60} />}
      title={title}
      flag={flag}
    />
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

function useGroupRow(thread: Thread) {
  const bots = useStore((s) => s.bots);
  const openId = useStore((s) => s.openThreadId);
  const flag: Flag = thread.needsYou ? "needs" : thread.unread > 0 ? "unread" : null;
  return {
    members: thread.memberIds.map((id) => bots.find((b) => b.id === id)).filter((b): b is Bot => !!b),
    title: threadTitle(thread, bots),
    active: openId === thread.id,
    flag,
  };
}

function GroupRow({ thread }: { thread: Thread }) {
  const { members, title, active, flag } = useGroupRow(thread);
  return (
    <RowShell
      label={`Thread: ${title}`}
      threadId={thread.id}
      active={active}
      onClick={() => openThread(thread.id)}
      avatar={<AvatarStack bots={members} size={44} />}
      title={title}
      time={formatTime(thread.updatedAt)}
      preview={thread.preview}
      flag={flag}
    />
  );
}

function Rail({ pinned, rest }: { pinned: Row[]; rest: Row[] }) {
  const icon = (r: Row) => (
    <RowMenu key={rowId(r)} row={r}>
      {r.kind === "bot" ? <BotRailItem bot={r.bot} threads={r.threads} pending={r.pending} /> : <GroupRailItem thread={r.thread} />}
    </RowMenu>
  );
  return (
    <TooltipProvider delayDuration={150}>
      <aside aria-label="Bots" className="flex h-full w-[72px] flex-col items-center border-r border-sidebar-border bg-sidebar">
        <header className="window-drag flex w-full justify-center pt-3 pb-2 [[data-title-bar=darwin]_&]:pt-12">
          <WindowControls compact />
        </header>
        <div className="flex min-h-0 w-full flex-1 flex-col items-center">
          {pinned.length > 0 && (
            <>
              <div role="group" aria-label="Pinned" className="flex max-h-1/2 w-full flex-none flex-col items-center gap-1 overflow-y-auto pb-2">
                {pinned.map(icon)}
              </div>
              <div className="h-px w-14 flex-none bg-sidebar-border" />
            </>
          )}
          <nav aria-label="Chats" className="flex w-full flex-1 flex-col items-center gap-1 overflow-y-auto py-2">
            {rest.map(icon)}
          </nav>
        </div>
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
      <TooltipTrigger asChild onFocus={(e) => !e.currentTarget.matches(":focus-visible") && e.preventDefault()}>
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
        <span className="line-clamp-2 text-muted-foreground">{preview}</span>
      </TooltipContent>
    </Tooltip>
  );
}

function BotRailItem({ bot, threads, pending }: { bot: Bot; threads: Thread[]; pending?: Thread }) {
  const { active, flag, note, open } = useBotRow(bot, threads, pending);
  return (
    <div {...leadGroup(bot)}>
      <RailItem
        label={`Bot ${bot.name}`}
        active={active}
        onClick={open}
        avatar={
          <span className="relative">
            <LiveAvatar bot={bot} size={40} />
            {bot.isTeamLead && (
              <span className={cn("absolute -right-1 -bottom-1 grid size-4 place-items-center rounded-full bg-amber-500 ring-2", active ? "ring-sidebar-accent" : "ring-sidebar")}>
                <Star className="size-2.5 fill-white text-white" />
              </span>
            )}
          </span>
        }
        icon={<BotAvatar shape={bot.shape} color={bot.color} size={16} />}
        title={bot.name}
        preview={note ?? (threads[0]?.preview || "No messages yet")}
        flag={flag}
      />
    </div>
  );
}

function GroupRailItem({ thread }: { thread: Thread }) {
  const { members, title, active, flag } = useGroupRow(thread);
  return (
    <RailItem
      label={`Thread: ${title}`}
      threadId={thread.id}
      active={active}
      onClick={() => openThread(thread.id)}
      avatar={<AvatarStack bots={members} size={40} />}
      icon={<AvatarStack bots={members} size={16} />}
      title={title}
      preview={thread.preview || "No messages yet"}
      flag={flag}
    />
  );
}
