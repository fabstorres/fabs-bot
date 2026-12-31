import { type ReactNode, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ChevronRight, Clock, File, Folder, Pencil, Play, UserPlus, X } from "lucide-react";
import { toast } from "sonner";
import { formatSize } from "../../../shared/files";
import { scheduleLabel } from "../../../shared/routines";
import type { Bot, Routine, Thread } from "../../../shared/types";
import { api, formatTime } from "../api";
import { useLoad, useWindowEvent } from "../hooks";
import { runRoutine } from "../routines";
import { closePanel, openModal, openNestedThread, openScreen, openThread, threadTitle, useStore } from "../store";
import { BotAvatar, LiveAvatar } from "./BotAvatar";
import { ScreenTile } from "./Screen";
import { AddBot, DeleteThreadButton, RenameThread } from "./ThreadActions";
import { Button } from "@/components/ui/button";
import { WindowControls } from "./WindowControls";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

function closeDesk() {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  flushSync(closePanel);
  document.getElementById("open-desk")?.focus();
}

export function uncoverChat() {
  if (onPhone() && useStore.getState().panelOpen) closeDesk();
}

function focusOnPhone(button: HTMLButtonElement | null) {
  if (onPhone()) button?.focus();
}

export function Drawer({ label, children }: { label: string; children: ReactNode }) {
  useWindowEvent("keydown", (e) => {
    if (e.key === "Escape" && !e.repeat && !e.defaultPrevented && onPhone() && !useStore.getState().page) closeDesk();
  });
  return (
    <aside
      aria-label={label}
      className="fixed inset-0 z-40 flex flex-col bg-background animate-in slide-in-from-right-4 md:absolute md:inset-y-0 md:right-0 md:left-auto md:z-30 md:w-[360px] md:max-w-full md:flex-none md:border-l md:shadow-lg md:@[30rem]:static md:@[30rem]:z-auto md:@[30rem]:shadow-none"
    >
      <header className="window-drag max-md:traffic-lights-space flex h-14 flex-none items-center gap-1 px-3">
        <WindowControls className="md:hidden" />
        <Button ref={focusOnPhone} variant="ghost" size="icon" className="ml-auto rounded-full" onClick={closeDesk} aria-label="Close desk">
          <X className="size-5" />
        </Button>
      </header>
      <div className="flex-1 overflow-y-auto px-4 pb-6 wrap-anywhere">{children}</div>
    </aside>
  );
}

export function BotPicker({ members, bot, onPick }: { members: Bot[]; bot: Bot; onPick(botId: string): void }) {
  if (members.length < 2) return null;
  return (
    <div className="flex flex-wrap justify-center gap-1">
      {members.map((m) => (
        <button
          key={m.id}
          aria-label={`Show ${m.name}`}
          aria-pressed={m.id === bot.id}
          className={cn("rounded-full p-1 hover:bg-muted", m.id === bot.id && "bg-accent hover:bg-accent")}
          onClick={() => onPick(m.id)}
        >
          <BotAvatar shape={m.shape} color={m.color} size={24} />
        </button>
      ))}
    </div>
  );
}

export function BotDesk({ bot, openId }: { bot: Bot; openId: string }) {
  return (
    <>
      <ScreenTile key={`screen-${bot.id}`} bot={bot} onOpen={() => openScreen(bot.id)} />
      <Desk key={bot.id} bot={bot} />
      <Routines bot={bot} />
      <OtherChats bot={bot} openId={openId} />
    </>
  );
}

export function DeskPanel({ thread }: { thread: Thread }) {
  const bots = useStore((s) => s.bots);
  const members = thread.memberIds.map((id) => bots.find((b) => b.id === id)).filter((b): b is Bot => !!b);
  const [pickedId, setPickedId] = useState(members[0]?.id);
  const [page, setPage] = useState("desk");
  const bot = members.find((b) => b.id === pickedId) ?? members[0];
  if (!bot)
    return (
      <Drawer label="Chat details">
        <ThisChat thread={thread} />
      </Drawer>
    );

  return (
    <Drawer label={`${bot.name}'s desk`}>
      <div className="flex flex-col items-center gap-3 pt-2 pb-5 text-center">
        <LiveAvatar bot={bot} size={72} />
        <h2 className="text-lg font-semibold">{bot.name}</h2>
        <BotPicker members={members} bot={bot} onPick={setPickedId} />
      </div>
      <Tabs value={page} onValueChange={setPage} className="gap-5">
        <TabsList className="self-center rounded-full" aria-label="Desk sections">
          <TabsTrigger value="desk" className="rounded-full px-4">
            Desk
          </TabsTrigger>
          <TabsTrigger value="settings" className="rounded-full px-4">
            Settings
          </TabsTrigger>
        </TabsList>
        <TabsContent value="desk">
          <BotDesk bot={bot} openId={thread.id} />
          <div className="mt-6 border-t pt-5">
            <ThisChat thread={thread} />
          </div>
        </TabsContent>
        <TabsContent value="settings">
          <BotSettings key={bot.id} bot={bot} />
        </TabsContent>
      </Tabs>
    </Drawer>
  );
}

function ThisChat({ thread }: { thread: Thread }) {
  const canAddBot = useStore((s) => s.bots.length > 1) && thread.kind === "direct";
  const [renaming, setRenaming] = useState(false);
  const renameButton = useRef<HTMLButtonElement>(null);
  return (
    <section aria-label="This chat" className="flex flex-col gap-3">
      <h3 className="px-1 text-sm text-muted-foreground">This chat</h3>
      <Button ref={renameButton} variant="outline" className="rounded-full" onClick={() => setRenaming(true)}>
        <Pencil /> Rename
      </Button>
      {canAddBot && (
        <AddBot thread={thread}>
          <Button variant="outline" className="rounded-full">
            <UserPlus /> Bring in a bot
          </Button>
        </AddBot>
      )}
      <DeleteThreadButton thread={thread} />
      {renaming && <RenameThread thread={thread} trigger={renameButton} onClose={() => setRenaming(false)} />}
    </section>
  );
}

type Editable = "name" | "label" | "role";

/** Name, label and description, saved as you leave each field. The rest lives in the full editor. */
function BotSettings({ bot }: { bot: Bot }) {
  const [draft, setDraft] = useState<Partial<Record<Editable, string>>>({});
  const [error, setError] = useState("");
  const field = (key: Editable) => ({
    value: draft[key] ?? bot[key],
    onChange: (e: { target: { value: string } }) => setDraft({ ...draft, [key]: e.target.value }),
    onBlur: () => {
      const value = draft[key]?.trim();
      const clearIfUnchanged = () => setDraft((d) => (d[key]?.trim() === value ? { ...d, [key]: undefined } : d));
      if (value === undefined) return;
      if (value === bot[key] || (key === "name" && !value)) return clearIfUnchanged();
      setError("");
      api.put(`/api/bots/${bot.id}`, { [key]: value }).then(clearIfUnchanged, (e) => setError((e as Error).message));
    },
  });
  return (
    <section className="flex flex-col gap-5" aria-label={`${bot.name} settings`}>
      <div className="flex flex-col gap-2">
        <Label htmlFor="bot-settings-name">Name</Label>
        <Input id="bot-settings-name" {...field("name")} />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="bot-settings-label">Label (optional)</Label>
        <Input id="bot-settings-label" placeholder="Research, marketing, admin" {...field("label")} />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="bot-settings-role">Description</Label>
        <Textarea id="bot-settings-role" rows={3} placeholder={`What is ${bot.name} for?`} {...field("role")} />
      </div>
      {error && <p className="text-sm text-failing">{error}</p>}
      <Button variant="outline" className="rounded-full" onClick={() => openModal({ kind: "bot", botId: bot.id })} aria-label={`Edit ${bot.name}`}>
        More settings
      </Button>
    </section>
  );
}

/** On a phone the desk covers the whole screen, so it has to step aside for the chat you picked. */
export const onPhone = () => !window.matchMedia("(min-width: 768px)").matches;

type Entry = { name: string; dir: boolean; size: number; mtime: number; path: string };

function Desk({ bot }: { bot: Bot }) {
  const [path, setPath] = useState("");
  const { data, error } = useLoad(
    () => api.get<{ root: string; path: string; entries: Entry[] }>(`/api/bots/${bot.id}/files?path=${encodeURIComponent(path)}`),
    [bot.id, path],
  );
  const crumbs = path ? path.split("/") : [];
  return (
    <section>
      <div className="overflow-hidden rounded-2xl border bg-muted/40">
        <div className="flex items-center gap-1 overflow-x-auto border-b bg-background px-3 py-2 text-[13px] text-muted-foreground">
          <button className="flex-none hover:text-foreground" title={data?.root} onClick={() => setPath("")}>
            {data?.root.split("/").pop() ?? "…"}
          </button>
          {crumbs.map((c, i) => (
            <span key={i} className="flex flex-none items-center gap-1">
              <ChevronRight className="size-3" />
              <button className="hover:text-foreground" onClick={() => setPath(crumbs.slice(0, i + 1).join("/"))}>
                {c}
              </button>
            </span>
          ))}
        </div>
        <div className="max-h-64 overflow-y-auto p-1.5" role="group" aria-label="Desk files">
          {error && <p className="p-3 text-sm text-failing">{error}</p>}
          {data?.entries.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">Empty desk. Files the bot makes show up here.</p>}
          {data?.entries.map((e) => (
            <button
              key={e.path}
              className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-background"
              aria-label={`${e.dir ? "Folder" : "File"} ${e.name}`}
              onClick={() =>
                e.dir ? setPath(e.path) : openModal({ kind: "file", url: `/api/bots/${bot.id}/file?path=${encodeURIComponent(e.path)}`, name: e.name })
              }
            >
              {e.dir ? <Folder className="size-4 flex-none text-sky-600" /> : <File className="size-4 flex-none text-muted-foreground" />}
              <span className="min-w-0 flex-1 truncate">{e.name}</span>
              <span className="flex-none text-xs text-muted-foreground">{e.dir ? "" : formatSize(e.size)}</span>
            </button>
          ))}
        </div>
      </div>
      <p className="mt-2 text-center text-[13px] text-muted-foreground">{bot.name}'s desk</p>
    </section>
  );
}

function Routines({ bot }: { bot: Bot }) {
  const modal = useStore((s) => s.modal);
  const routines = useLoad(() => api.get<Routine[]>("/api/routines"), [bot.id, modal]);
  const list = routines.data?.filter((r) => r.botId === bot.id) ?? [];

  function toggle(r: Routine, enabled: boolean) {
    api.patch(`/api/routines/${r.id}`, { enabled }).then(routines.reload, (e) => toast.error(`Couldn't update ${r.name}`, { description: (e as Error).message }));
  }

  return (
    <section className="mt-6">
      <h3 className="mb-2 px-1 text-sm text-muted-foreground">Routines</h3>
      {list.length === 0 && (
        <p className="px-1 text-sm text-muted-foreground">
          None yet. Ask {bot.name} to do something on a schedule, or add one in{" "}
          <button className="underline underline-offset-2" onClick={() => openModal({ kind: "bot", botId: bot.id })}>
            settings
          </button>
          .
        </p>
      )}
      <div className="flex flex-col gap-2">
        {list.map((r) => (
          <div key={r.id} className="group flex items-center gap-3 rounded-xl border bg-card px-3 py-2.5" role="group" aria-label={`Routine ${r.name}`}>
            <Clock className={cn("size-4 flex-none", r.enabled ? "text-foreground" : "text-muted-foreground")} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">{r.name}</div>
              <div className="truncate text-[13px] text-muted-foreground">{r.enabled ? scheduleLabel(r.cron) : "Paused"}</div>
            </div>
            <Button
              variant="ghost"
              size="icon-sm"
              className="rounded-full opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
              onClick={() => runRoutine(r, routines.reload)}
              aria-label={`Run ${r.name} now`}
              title="Run now"
            >
              <Play className="size-3.5" />
            </Button>
            <Switch checked={r.enabled} onCheckedChange={(enabled) => toggle(r, enabled)} aria-label={`Enable ${r.name}`} />
          </div>
        ))}
      </div>
    </section>
  );
}

function OtherChats({ bot, openId }: { bot: Bot; openId: string }) {
  const bots = useStore((s) => s.bots);
  const others = useStore((s) => s.threads).filter((t) => t.id !== openId && t.memberIds.includes(bot.id));
  if (!others.length) return null;
  return (
    <section className="mt-6">
      <h3 className="mb-1 px-1 text-sm text-muted-foreground">Chats</h3>
      {others.map((t) => (
        <button
          key={t.id}
          className="flex w-full items-center gap-2 rounded-xl px-1 py-2 text-left hover:bg-muted"
          onClick={() => {
            if (t.kind === "backchannel") openNestedThread(t.id);
            else openThread(t.id);
            if (onPhone()) closePanel();
          }}
        >
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{threadTitle(t, bots)}</span>
            <span className="block truncate text-[13px] text-muted-foreground">{t.preview}</span>
          </span>
          <span className="flex-none text-xs text-muted-foreground">{formatTime(t.updatedAt)}</span>
        </button>
      ))}
    </section>
  );
}
