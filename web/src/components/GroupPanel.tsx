import { useId, useRef, useState, type RefObject } from "react";
import { AppWindow, File, Plus, Webhook } from "lucide-react";
import { toast } from "sonner";
import type { Bot, SharedItem, Thread } from "../../../shared/types";
import { api, formatTime } from "../api";
import { useLoad } from "../hooks";
import { closePanel, isConnected, openDirect, openModal, openPage, panelFloats, threadTitle, useStore } from "../store";
import { AvatarStack, BotAvatar, LiveAvatar } from "./BotAvatar";
import { BotDesk, BotPicker, Drawer } from "./DeskPanel";
import { Modal } from "./Modal";
import { WebhookDialog } from "./Webhook";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const TABS = { details: "Details", library: "Library", members: "Members" };

export function GroupPanel({ thread }: { thread: Thread }) {
  const bots = useStore((s) => s.bots);
  const members = thread.memberIds.map((id) => bots.find((b) => b.id === id)).filter((b): b is Bot => !!b);
  const memberList = useRef<HTMLDivElement>(null);
  return (
    <Drawer label="Group details">
      <div className="flex flex-col items-center gap-3 pt-2 pb-5 text-center">
        <AvatarStack bots={members} size={72} />
        <h2 className="text-lg font-semibold">{threadTitle(thread, bots)}</h2>
      </div>
      <Tabs defaultValue="details" className="gap-5">
        <TabsList className="self-center rounded-full" aria-label="Group sections">
          {Object.entries(TABS).map(([value, label]) => (
            <TabsTrigger key={value} value={value} className="rounded-full px-4">
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="details">
          <Details thread={thread} members={members} />
        </TabsContent>
        <TabsContent value="library">
          <Library thread={thread} />
        </TabsContent>
        <TabsContent value="members" ref={memberList}>
          <Members thread={thread} members={members} list={memberList} />
        </TabsContent>
      </Tabs>
    </Drawer>
  );
}

function Details({ thread, members }: { thread: Thread; members: Bot[] }) {
  const bots = useStore((s) => s.bots);
  const [pickedId, setPickedId] = useState<string>();
  const bot = members.find((b) => b.id === pickedId) ?? members[0];
  const save = (patch: Partial<Pick<Thread, "title" | "topic">>) => api.patch(`/api/threads/${thread.id}`, patch);
  return (
    <div className="flex flex-col gap-5">
      <SavedField label="Name" value={thread.title} placeholder={threadTitle({ ...thread, title: "" }, bots)} save={(title) => save({ title })} />
      <SavedField label="Topic" value={thread.topic} placeholder="What is this chat about?" save={(topic) => save({ topic })} />
      <WebhookRow thread={thread} />
      {bot && (
        <section aria-label={`${bot.name}'s desk`} className="border-t pt-5">
          <div className="mb-4 flex flex-col items-center gap-2">
            <BotPicker members={members} bot={bot} onPick={setPickedId} />
            <h3 className="text-center font-medium">{bot.name}</h3>
          </div>
          <BotDesk bot={bot} openId={thread.id} />
          <Button variant="outline" className="mt-6 w-full rounded-full" onClick={() => openModal({ kind: "bot", botId: bot.id })}>
            <span className="truncate">Edit {bot.name}</span>
          </Button>
        </section>
      )}
    </div>
  );
}

function SavedField({ label, value, placeholder, save }: { label: string; value: string; placeholder: string; save(value: string): Promise<unknown> }) {
  const id = useId();
  const [draft, setDraft] = useState<string>();
  const [error, setError] = useState("");

  function leave() {
    const next = draft?.trim();
    const clear = () => setDraft((d) => (d?.trim() === next ? undefined : d));
    setError("");
    if (next === undefined || next === value) return clear();
    save(next).then(clear, (e: Error) => setError(e.message));
  }

  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} value={draft ?? value} placeholder={placeholder} onChange={(e) => setDraft(e.target.value)} onBlur={leave} />
      {error && (
        <p role="alert" className="text-sm text-failing">
          {error}
        </p>
      )}
    </div>
  );
}

function WebhookRow({ thread }: { thread: Thread }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const action = thread.hasWebhook ? "Edit" : "Set up";
  return (
    <div className="flex items-center gap-3 rounded-xl border bg-card px-3 py-2.5" role="group" aria-label="Webhook">
      <Webhook className="size-4 flex-none text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium">Outgoing webhook</div>
        <div className="text-[13px] text-muted-foreground">{thread.hasWebhook ? "Set up" : "Not set up"}</div>
      </div>
      <Button ref={button} variant="outline" size="sm" className="rounded-full" aria-label={`${action} outgoing webhook`} onClick={() => setOpen(true)}>
        {action}
      </Button>
      {open && <WebhookDialog threadId={thread.id} trigger={button} onClose={() => setOpen(false)} />}
    </div>
  );
}

function Library({ thread }: { thread: Thread }) {
  const bots = useStore((s) => s.bots);
  const shared = useStore((s) => (s.messages[thread.id] ?? []).flatMap((m) => m.parts).filter((p) => p.type === "file" || p.type === "html").length);
  const online = useStore(isConnected);
  const { data, error } = useLoad(() => api.get<SharedItem[]>(`/api/threads/${thread.id}/library`), [thread.id, shared, online]);
  if (error && !data) {
    return (
      <p role="alert" className="text-center text-sm text-failing">
        {error}
      </p>
    );
  }
  if (data?.length === 0) return <p className="px-8 py-20 text-center text-sm text-muted-foreground">Pages and files bots share in this chat show up here.</p>;
  return (
    <ul aria-label="Library" className="flex flex-col gap-1">
      {data?.map((item) => {
        const Icon = item.type === "html" ? AppWindow : File;
        return (
          <li key={item.fileId}>
            <button
              className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-muted"
              onClick={() =>
                item.type === "html" ? openPage({ fileId: item.fileId, title: item.name }) : openModal({ kind: "file", url: `/files/${item.fileId}`, name: item.name })
              }
            >
              <Icon className="size-5 flex-none text-muted-foreground" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{item.name}</span>{" "}
                <span className="block truncate text-[13px] text-muted-foreground">
                  {bots.find((b) => b.id === item.botId)?.name ?? "A former bot"} · {formatTime(item.sharedAt)}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function Members({ thread, members, list }: { thread: Thread; members: Bot[]; list: RefObject<HTMLDivElement | null> }) {
  const others = useStore((s) => s.bots).filter((b) => !thread.memberIds.includes(b.id));
  const [confirming, setConfirming] = useState<Bot>();
  const pressed = useRef<HTMLButtonElement>(null);

  function remove(bot: Bot) {
    setConfirming(undefined);
    api.del(`/api/threads/${thread.id}/members/${bot.id}`).then(
      () => list.current?.focus(),
      (e: Error) => toast.error(`Couldn't remove ${bot.name}`, { description: e.message }),
    );
  }

  function ask(bot: Bot) {
    const working = useStore.getState().messages[thread.id]?.some((m) => m.botId === bot.id && m.status === "streaming");
    if (working) setConfirming(bot);
    else remove(bot);
  }

  return (
    <>
      <ul aria-label="Members">
        {members.map((bot) => (
          <li key={bot.id} className="group flex items-center gap-2 rounded-xl pr-2 focus-within:bg-muted hover:bg-muted">
            <button
              className="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-2 py-2 text-left text-sm"
              aria-label={`Chat with ${bot.name}`}
              onClick={() => {
                void openDirect(bot.id);
                if (panelFloats()) closePanel();
              }}
            >
              <LiveAvatar bot={bot} size={28} />
              <span className="truncate">{bot.name}</span>
            </button>
            {members.length > 1 && (
              <Button
                variant="ghost"
                size="sm"
                className="h-7 rounded-full bg-destructive/10 text-destructive opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-destructive/20 hover:text-destructive dark:hover:bg-destructive/20 [@media(hover:none)]:opacity-100"
                aria-label={`Remove ${bot.name}`}
                onClick={(e) => {
                  if (e.detail > 1) return;
                  pressed.current = e.currentTarget;
                  ask(bot);
                }}
              >
                Remove
              </Button>
            )}
          </li>
        ))}
      </ul>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" className="h-11 w-full justify-start gap-3 rounded-xl px-2 font-normal text-muted-foreground has-[>svg]:px-2">
            <Plus className="mx-1.5" /> Add member
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-56" aria-label="Add member">
          {others.map((b) => (
            <DropdownMenuItem
              key={b.id}
              onSelect={() =>
                void api.post(`/api/threads/${thread.id}/members`, { botId: b.id }).catch((e: Error) => toast.error(`Couldn't add ${b.name}`, { description: e.message }))
              }
            >
              <BotAvatar shape={b.shape} color={b.color} size={18} /> <span className="truncate">{b.name}</span>
            </DropdownMenuItem>
          ))}
          {others.length === 0 && <DropdownMenuItem disabled>Every bot is already in this chat</DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
      {confirming && (
        <Modal
          title={`Remove ${confirming.name}?`}
          onClose={() => setConfirming(undefined)}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            pressed.current?.focus();
          }}
        >
          <div className="flex flex-col gap-4">
            <p className="text-muted-foreground">{confirming.name} is working in this chat. Removing it stops that work. Its messages stay.</p>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setConfirming(undefined)}>
                Cancel
              </Button>
              <Button variant="destructive" className="rounded-full px-6" onClick={() => remove(confirming)}>
                Remove
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
