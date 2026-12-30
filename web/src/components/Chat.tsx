import { type ReactNode, type RefObject, type UIEvent, useId, useRef, useState } from "react";
import { ArrowUp, ChevronLeft, Ellipsis, LoaderCircle, Mic, Paperclip, Pencil, Square, Trash2, UserPlus, Webhook, X } from "lucide-react";
import { mentionedBots } from "../../../shared/mentions";
import { askedTogether, isOpen, openQuestion } from "../../../shared/questions";
import { shownSurface, usingScreen } from "../../../shared/screens";
import type { Bot, Thread } from "../../../shared/types";
import { api, isImage } from "../api";
import { toast } from "sonner";
import { attachFiles, enterThread, goBack, isConnected, openModal, threadTitle, togglePanel, updateAttachments, useStore } from "../store";
import { useNow } from "../hooks";
import { answerStep, finishedElsewhere, leaveAnswered, questionToAnswer, stayOn, useSteps } from "../questionSteps";
import { canDictate, useDictation } from "./useDictation";
import { accentStyle, useTheme } from "../theme";
import { AvatarStack, BotAvatar, LiveAvatar } from "./BotAvatar";
import { MentionInput, type MentionInputHandle } from "./MentionInput";
import { MessageList } from "./Messages";
import { Modal } from "./Modal";
import { ModelBanner } from "./ModelBanner";
import { OfflineBanner } from "./OfflineBanner";
import { WebhookDialog } from "./Webhook";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { pcBridge } from "../pcBridge";
import { SidebarToggle } from "./Sidebar";
import { WindowControls } from "./WindowControls";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

type OpenQuestion = ReturnType<typeof openQuestion>;
type CardRef = { messageId: string; index: number } | null;

export function Chat({ thread, side = false }: { thread: Thread; side?: boolean }) {
  const bots = useStore((s) => s.bots);
  const messages = useStore((s) => s.messages[thread.id]);
  const accent = useTheme((s) => s.accent);
  const members = thread.memberIds.map((id) => bots.find((b) => b.id === id)).filter((b): b is Bot => !!b);

  const working = !!messages?.some((m) => m.status === "streaming" || m.parts.some((p) => p.type === "limit" && p.auto && !p.ended));
  const multi = thread.kind !== "direct";
  const title = threadTitle(thread, bots);
  const tint = accent === "bot" && thread.kind === "direct" && members[0] ? accentStyle(members[0].color) : undefined;
  const hasDesk = members.length > 0 && thread.kind !== "backchannel" && !side;
  const hasWindowControls = !!pcBridge?.windowControls;
  const draftCardKey = `draft-card:${thread.id}`;
  const [selectedCard, setSelectedCard] = useState<CardRef>(null);
  const [draftCard, setDraftCard] = useState<CardRef>(() => JSON.parse(sessionStorage.getItem(draftCardKey) ?? "null"));
  const picked = draftCard ?? selectedCard;
  const message = messages?.find((m) => m.id === picked?.messageId);
  const askedSet = picked && message ? askedTogether(message.parts, picked.index) : [];
  const pickedCard: OpenQuestion = picked && message && askedSet.some((q) => isOpen(q.part)) ? { message, index: picked.index } : null;
  const openCard = pickedCard ?? openQuestion(messages ?? []);
  const shownIndex = useSteps((all) => openCard && questionToAnswer(all, openCard.message, openCard.index));
  const activeCard = openCard && shownIndex !== null ? { message: openCard.message, index: shownIndex } : null;

  function linkDraft(text: string) {
    if (text && draftCard) return;
    const card = text ? activeCard : null;
    if (card) stayOn(card.message, card.index);
    const link = card && { messageId: card.message.id, index: card.index };
    setDraftCard(link);
    sessionStorage.setItem(draftCardKey, JSON.stringify(link));
  }

  return (
    <section
      className={cn("@container flex h-full min-w-0 flex-1 flex-col bg-background", side && "md:hidden md:w-[360px] md:flex-none md:border-l md:@[40rem]:flex")}
      style={tint}
      role="region"
      aria-label={`Thread with ${title}`}
      data-thread-id={thread.id}
      data-accent={tint ? "bot" : undefined}
    >
      <header
        className={cn(
          "window-drag flex h-14 flex-none items-center gap-1.5 grid-cols-[minmax(var(--wing),1fr)_minmax(0,auto)_minmax(var(--wing),1fr)] @[18rem]:gap-2 @[18rem]:px-3",
          hasDesk ? "justify-between px-2 md:@max-[16rem]:gap-0 md:@max-[16rem]:px-1" : "justify-end px-1 @[8.5rem]:justify-between @[8.5rem]:px-2",
          "[--wing:2.25rem]",
          "max-md:[[data-title-bar=darwin]_&]:[--wing:6.5rem]",
          hasWindowControls && "max-md:[--wing:9rem]",
          thread.kind === "backchannel" && !side && "md:[--wing:4.75rem]",
          !side && "md:@[24rem]:px-5",
          "md:@[16rem]:grid",
          hasWindowControls ? "@[26rem]:grid" : "@[22rem]:grid",
        )}
      >
        <div className={cn("max-md:traffic-lights-space flex shrink-0 items-center gap-1", thread.kind !== "backchannel" && side && "md:@max-[16rem]:hidden")}>
          <WindowControls className="md:hidden" />
          {!side && <SidebarToggle />}
          <Button variant="ghost" size="icon" className={cn("rounded-full", thread.kind !== "backchannel" && "md:hidden")} onClick={goBack} aria-label="Back">
            <ChevronLeft className="size-5" />
          </Button>
        </div>
        <ThreadPill thread={thread} members={members} title={title} side={side} hasDesk={hasDesk} />
        <div className="flex shrink-0 items-center justify-end gap-1">
          <ThreadMenu thread={thread} members={members} />
        </div>
      </header>

      <div className="flex flex-1 flex-col-reverse overflow-y-auto px-4 pt-4 pb-5" role="log" aria-label="Conversation" onScroll={snapToBottom}>
        <div className="mx-auto flex w-full max-w-5xl flex-[1_0_auto] flex-col gap-2">
          {thread.kind === "backchannel" && (
            <p className="mx-auto w-full max-w-3xl py-2 text-center text-[13px] text-muted-foreground">
              Private channel between {members.map((m) => m.name).join(" and ")}. You can read along or step in.
            </p>
          )}
          {!messages && (
            <div className="m-auto text-muted-foreground">
              <span className="typing">
                <i />
                <i />
                <i />
              </span>
            </div>
          )}
          {messages && messages.length === 0 && members[0] && <Hello members={members} title={title} />}
          {messages && <MessageList messages={messages} bots={bots} multi={multi} onSelectOther={(messageId, index) => setSelectedCard({ messageId, index })} />}
        </div>
      </div>

      <Composer
        thread={thread}
        members={members}
        working={working}
        card={activeCard}
        loading={!!draftCard && !messages}
        finishedSet={draftCard && !pickedCard ? askedSet[0]?.part.setId : undefined}
        onDraft={linkDraft}
        onClearCard={() => setSelectedCard(null)}
      />
    </section>
  );
}

function snapToBottom(e: UIEvent<HTMLElement>) {
  if (e.currentTarget.scrollTop > 0) e.currentTarget.scrollTop = 0;
}

function ThreadPill({ thread, members, title, side, hasDesk }: { thread: Thread; members: Bot[]; title: string; side: boolean; hasDesk: boolean }) {
  const className = cn(
    "h-9 max-w-full min-w-0 items-center gap-2 justify-self-center overflow-hidden rounded-full border bg-muted/70 shadow-xs",
    hasDesk ? "flex" : "hidden @[8.5rem]:flex",
    members.length > 0 ? "px-1.5 @[14rem]:pr-3.5" : "px-3.5",
    thread.topic && "@[18rem]:pr-2",
  );
  const content = (
    <>
      {members.length === 1 ? <LiveAvatar bot={members[0]!} size={24} /> : members.length > 1 ? <AvatarStack bots={members} size={24} /> : null}
      <span className={cn("min-w-0 truncate text-sm font-semibold", members.length > 0 && "hidden @[14rem]:block")}>{title}</span>
      {thread.topic && (
        <Badge
          variant="outline"
          className={cn("hidden max-w-28 min-w-0 shrink truncate bg-background/80 text-muted-foreground @[18rem]:block", !side && "md:@[24rem]:max-w-44")}
        >
          {thread.topic}
        </Badge>
      )}
    </>
  );
  if (!hasDesk) return <div className={className}>{content}</div>;
  return (
    <DeskPill members={members} className={className}>
      {content}
    </DeskPill>
  );
}

function DeskPill({ members, className, children }: { members: Bot[]; className: string; children: ReactNode }) {
  const panelOpen = useStore((s) => s.panelOpen);
  const screens = useStore((s) => s.screens);
  const computers = useStore((s) => s.computers);
  const now = useNow(5_000);
  const shown = (botId: string) => shownSurface(computers, botId);
  const busy = members.find((m) => usingScreen((shown(m.id) === "computer" ? computers : screens)[m.id], now));
  const busyOn = busy && shown(busy.id) === "computer" ? "computer" : "screen";
  return (
    <button
      type="button"
      className={cn(
        className,
        "cursor-pointer transition-colors outline-none hover:bg-accent focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 active:bg-accent/80",
        panelOpen && "bg-accent",
      )}
      title={busy ? `${busy.name} is using its ${busyOn}` : "Open the bot's desk and routines"}
      id="open-desk"
      aria-label="Open desk"
      aria-pressed={panelOpen}
      onClick={togglePanel}
    >
      {children}
      {busy && <span className="size-2 flex-none rounded-full" style={{ background: busy.color }} role="img" aria-label={`${busy.name} is using its ${busyOn}`} />}
    </button>
  );
}

function Hello({ members, title }: { members: Bot[]; title: string }) {
  const solo = members.length === 1 ? members[0] : undefined;
  return (
    <div className="m-auto flex flex-col items-center gap-2 py-10 text-center">
      <AvatarStack bots={members} size={112} />
      <h3 className="mt-2 text-xl font-semibold">{solo?.name ?? title}</h3>
      {solo && <p className="max-w-sm text-muted-foreground">{solo.role || "Ready when you are."}</p>}
    </div>
  );
}

function ThreadMenu({ thread, members }: { thread: Thread; members: Bot[] }) {
  const bots = useStore((s) => s.bots);
  const others = bots.filter((b) => !thread.memberIds.includes(b.id));
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [webhook, setWebhook] = useState(false);
  const more = useRef<HTMLButtonElement>(null);

  async function bringIn(botId: string) {
    const t = await api.post<Thread>(`/api/threads/${thread.id}/members`, { botId });
    if (t.id !== thread.id) enterThread(t);
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button ref={more} variant="ghost" size="icon" className="rounded-full" aria-label="More">
          <Ellipsis className="size-5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56" aria-label="Thread menu">
        <DropdownMenuItem onSelect={() => setRenaming(true)}>
          <Pencil /> Rename
        </DropdownMenuItem>
        {others.length > 0 && thread.kind !== "backchannel" && (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <UserPlus /> Bring in a bot
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {others.map((b) => (
                <DropdownMenuItem key={b.id} onSelect={() => void bringIn(b.id)}>
                  <BotAvatar shape={b.shape} color={b.color} size={18} /> {b.name}
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        )}
        {thread.kind === "group" && (
          <DropdownMenuItem onSelect={() => setWebhook(true)}>
            <Webhook /> Outgoing webhook
          </DropdownMenuItem>
        )}
        {members.map((m) => (
          <DropdownMenuItem key={m.id} onSelect={() => openModal({ kind: "bot", botId: m.id })}>
            <BotAvatar shape={m.shape} color={m.color} size={16} /> Edit {m.name}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(true)}>
          <Trash2 /> Delete thread
        </DropdownMenuItem>
      </DropdownMenuContent>
      {renaming && <RenameThread thread={thread} trigger={more} onClose={() => setRenaming(false)} />}
      {deleting && <DeleteThread thread={thread} members={members} trigger={more} onClose={() => setDeleting(false)} />}
      {webhook && <WebhookDialog threadId={thread.id} trigger={more} onClose={() => setWebhook(false)} />}
    </DropdownMenu>
  );
}

function DeleteThread({ thread, members, trigger, onClose }: { thread: Thread; members: Bot[]; trigger: RefObject<HTMLButtonElement | null>; onClose(): void }) {
  const bots = useStore((s) => s.bots);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const listId = useId();

  async function remove() {
    setBusy(true);
    setError("");
    try {
      await api.del(`/api/threads/${thread.id}`);
      onClose();
      goBack();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal
      title={`Delete “${threadTitle(thread, bots)}”?`}
      onClose={() => !busy && onClose()}
      onCloseAutoFocus={(e) => {
        e.preventDefault();
        trigger.current?.focus();
      }}
    >
      <div className="flex flex-col gap-4">
        <p className="text-muted-foreground">This deletes the thread and all its messages.</p>
        <div className="flex flex-col gap-2">
          <p id={listId} className="text-sm font-medium">
            Bots in this thread
          </p>
          <ul aria-labelledby={listId} className="flex flex-col gap-2">
            {members.map((m) => (
              <li key={m.id} className="flex items-center gap-2">
                <BotAvatar shape={m.shape} color={m.color} size={24} /> {m.name}
              </li>
            ))}
          </ul>
        </div>
        <p className="text-muted-foreground">
          {thread.kind === "direct" ? "The bot stays, and so does its work on disk." : "Each bot's 1:1 chat with you stays, and so does their work on disk."}
        </p>
        {error && (
          <p role="alert" className="text-sm text-failing">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" variant="destructive" className="rounded-full px-6" disabled={busy} onClick={remove}>
            Delete
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function RenameThread({ thread, trigger, onClose }: { thread: Thread; trigger: RefObject<HTMLButtonElement | null>; onClose(): void }) {
  const bots = useStore((s) => s.bots);
  const [title, setTitle] = useState(() => threadTitle(thread, bots));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <Modal
      title="Rename thread"
      onClose={() => !busy && onClose()}
      onCloseAutoFocus={(e) => {
        e.preventDefault();
        trigger.current?.focus();
      }}
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          try {
            await api.patch(`/api/threads/${thread.id}`, { title });
            onClose();
          } catch (e) {
            setError((e as Error).message);
            setBusy(false);
          }
        }}
      >
        <Input aria-label="Thread name" value={title} readOnly={busy} onFocus={(e) => e.target.select()} onChange={(e) => setTitle(e.target.value)} />
        {error && (
          <p role="alert" className="text-sm text-failing">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" className="rounded-full px-6" disabled={busy}>
            Save
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function Composer({
  thread,
  members,
  working,
  card,
  loading,
  finishedSet,
  onDraft,
  onClearCard,
}: {
  thread: Thread;
  members: Bot[];
  working: boolean;
  card: OpenQuestion;
  loading: boolean;
  finishedSet?: string;
  onDraft(text: string): void;
  onClearCard(): void;
}) {
  const bots = useStore((s) => s.bots);
  const online = useStore(isConnected);
  const draftKey = `draft:${thread.id}`;
  const [text, setText] = useState(() => sessionStorage.getItem(draftKey) ?? "");
  const files = useStore((s) => s.attachments[thread.id]) ?? [];
  const uploading = useStore((s) => !!s.uploads[thread.id]);
  const fileInput = useRef<HTMLInputElement>(null);
  const input = useRef<MentionInputHandle>(null);
  const dictation = useDictation(redraft);
  const setId = card ? askedTogether(card.message.parts, card.index)[0]?.part.setId : undefined;

  function draft(next: string) {
    onDraft(next);
    setText(next);
    sessionStorage.setItem(draftKey, next);
  }

  function redraft(next: string) {
    draft(next);
    input.current?.setText(next);
  }

  function attach(list: FileList | File[]) {
    if (list.length && online) void attachFiles(thread.id, [...list]);
  }

  function remove(fileId: string) {
    updateAttachments(thread.id, (f) => f.filter((x) => x.fileId !== fileId));
  }

  async function send(current = input.current?.getText() ?? text) {
    dictation.abort();
    const body = current.trim();
    if ((!body && !files.length) || uploading || loading) return;
    if (!online) {
      toast.warning("Not connected: message not sent", {
        id: "send-offline",
        description: "Reconnecting to the environment. Try again once it is connected.",
      });
      return;
    }
    const answering = card && !files.length && mentionedBots(body, bots).every((b) => b.id === card.message.botId);
    const missed = !!finishedSet && finishedElsewhere(finishedSet);
    if (missed || (answering && leaveAnswered(card.message, card.index))) {
      if (missed) onDraft("");
      toast.info("Not sent yet", { id: "answered-elsewhere", description: "This question was answered or closed on another device. Your text is still in the box." });
      return;
    }
    const joining = answering || thread.kind !== "group" ? [] : mentionedBots(body, bots).filter((b) => !thread.memberIds.includes(b.id));
    for (const b of joining) await api.post(`/api/threads/${thread.id}/members`, { botId: b.id });
    const sending = files;
    const message = { text: body, fileIds: sending.map((f) => f.fileId) };
    redraft("");
    updateAttachments(thread.id, () => []);
    const restore = () => {
      redraft([body, sessionStorage.getItem(draftKey)].filter(Boolean).join("\n"));
      updateAttachments(thread.id, (f) => [...sending, ...f]);
    };
    if (answering) {
      if (setId) return answerStep(card.message, setId, card.index, { text: body }).catch(restore);
      onClearCard();
      await api.post(`/api/messages/${card.message.id}/answer`, { partIndex: card.index, text: body }).catch(restore);
    } else {
      await api.post(`/api/threads/${thread.id}/messages`, message).catch(restore);
    }
  }

  const name = members.length === 1 ? members[0]!.name : thread.kind === "backchannel" ? "both bots" : "the group · @ to pick";
  const ready = !!text.trim() || files.length > 0;
  return (
    <footer
      className="flex-none px-3 pb-[max(12px,env(safe-area-inset-bottom))] md:px-5 md:pb-5"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => (e.preventDefault(), attach(e.dataTransfer.files))}
    >
      <OfflineBanner />
      <ModelBanner members={members} />
      <div className="mx-auto max-w-3xl rounded-3xl border bg-muted/50 p-1.5 shadow-[0_2px_12px_-4px_rgba(0,0,0,0.12)] transition-[color,box-shadow] has-[.ProseMirror-focused]:border-ring has-[.ProseMirror-focused]:ring-[3px] has-[.ProseMirror-focused]:ring-ring/50">
        {(files.length > 0 || uploading) && (
          <div className="flex flex-wrap items-center gap-2 px-2 pt-2 pb-2">
            {files.map((f) =>
              isImage(f.name) ? (
                <div key={f.fileId} className="relative size-24 flex-none">
                  <Button
                    variant="ghost"
                    className="size-full overflow-hidden rounded-2xl border bg-muted p-0"
                    aria-label={`Preview ${f.name}`}
                    onClick={() => openModal({ kind: "file", url: `/files/${f.fileId}`, name: f.name })}
                  >
                    <img src={`/files/${f.fileId}`} alt={f.name} className="size-full object-cover" />
                  </Button>
                  <Button variant="secondary" size="icon-xs" className="absolute top-1 right-1 rounded-full bg-background/95 shadow-sm" onClick={() => remove(f.fileId)} aria-label={`Remove ${f.name}`}>
                    <X />
                  </Button>
                </div>
              ) : (
                <Badge key={f.fileId} variant="secondary" className="max-w-full gap-1 py-1 pr-1">
                  <Paperclip className="shrink-0" /> <span className="truncate">{f.name}</span>
                  <button className="shrink-0 rounded-full p-0.5 hover:bg-black/10 dark:hover:bg-white/10" onClick={() => remove(f.fileId)} aria-label={`Remove ${f.name}`}>
                    <X className="size-3" />
                  </button>
                </Badge>
              ),
            )}
            {uploading && (
              <Badge variant="secondary" className="py-1">
                <LoaderCircle className="animate-spin" /> Uploading…
              </Badge>
            )}
          </div>
        )}
        <div className="relative flex items-end gap-1" onMouseDown={(e) => e.target === e.currentTarget && e.preventDefault()}>
          <Button variant="ghost" size="icon" className="rounded-full text-muted-foreground" onClick={() => fileInput.current?.click()} aria-label="Attach" disabled={uploading || !online}>
            <Paperclip className="size-5" />
          </Button>
          <input ref={fileInput} type="file" multiple hidden onChange={(e) => e.target.files && attach(e.target.files)} />
          <MentionInput
            ref={input}
            value={text}
            onChange={(next) => {
              dictation.abort();
              draft(next);
            }}
            autoFocus={window.matchMedia("(pointer: fine)").matches}
            onSubmit={send}
            bots={bots}
            ariaLabel="Message"
            placeholder={setId ? "Type your answer" : card ? "Type your answer, or talk about something else" : `Message ${name}`}
            onPasteFiles={attach}
          />
          {dictation.listening ? (
            <div role="group" aria-label="Dictation" className="flex h-9 flex-none items-center gap-1 rounded-full bg-background pr-3 text-sm text-muted-foreground shadow-xs ring-1 ring-border">
              <Button variant="ghost" size="icon" className="rounded-full text-foreground" onClick={dictation.stop} aria-label="Stop dictation">
                <Square className="size-3 fill-current" />
              </Button>
              <span role="timer" aria-label="Dictation time" className="tabular-nums text-foreground">
                {dictation.elapsed}
              </span>
              <span className="typing ml-1 [&_i]:size-1" aria-hidden>
                <i />
                <i />
                <i />
              </span>
            </div>
          ) : (
            canDictate && (
              <Button variant="ghost" size="icon" className="rounded-full" onClick={() => dictation.start(input.current?.getText() ?? text)} aria-label="Dictate">
                <Mic className="size-5" />
              </Button>
            )
          )}
          {working && !ready ? (
            <Button size="icon" className="rounded-full bg-bubble-user text-bubble-user-foreground hover:bg-bubble-user/90" onClick={() => api.post(`/api/threads/${thread.id}/stop`)} aria-label="Stop" disabled={!online}>
              <Square className="size-3.5 fill-current" />
            </Button>
          ) : (
            <Button size="icon" className="rounded-full bg-bubble-user text-bubble-user-foreground hover:bg-bubble-user/90" onClick={() => send()} disabled={!ready || uploading || !online} aria-label={online ? "Send" : "Environment disconnected"}>
              <ArrowUp className="size-5" strokeWidth={2.4} />
            </Button>
          )}
        </div>
      </div>
    </footer>
  );
}
