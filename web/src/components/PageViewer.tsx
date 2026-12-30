import { useState } from "react";
import { ChevronUp, Download, FileText, MessageCircle, X } from "lucide-react";
import { plain, readable } from "../../../shared/mentions";
import type { Bot, Message, Thread } from "../../../shared/types";
import { cleanDisplayText } from "../../../shared/visuals";
import { useWindowEvent } from "../hooks";
import { closePage, openPage, type Page, useStore } from "../store";
import { useTheme } from "../theme";
import { BotAvatar } from "./BotAvatar";
import { Composer, useChat } from "./Chat";
import { MessageList, WorkingStatus } from "./Messages";
import { type ProbeStatus, VisualCanvas } from "./Visual";
import { WindowControls } from "./WindowControls";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const RECENT = 10;
const ROOM_FOR_CHAT = 140;

const focusOnOpen = (el: HTMLElement | null) => el?.focus();

function newerVersion(messages: Message[], fileId: string): Page | undefined {
  const pages = messages.flatMap((m) => m.parts.flatMap((p) => (p.type === "html" ? [{ botId: m.botId, fileId: p.fileId, title: p.title }] : [])));
  const shown = pages.find((p) => p.fileId === fileId);
  const latest = pages.findLast((p) => p.botId === shown?.botId && p.title === shown?.title);
  return latest?.fileId === fileId ? undefined : latest;
}

export function PageViewer({ thread, page }: { thread: Thread; page: Page }) {
  const { fileId, title } = page;
  const messages = useStore((s) => s.messages[thread.id]);
  const dark = useTheme((s) => s.dark);
  const [chatOpen, setChatOpen] = useState(true);
  const [status, setStatus] = useState<ProbeStatus | null>(null);
  const newer = newerVersion(messages ?? [], fileId);

  useWindowEvent("keydown", (e) => {
    if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing) closePage();
  });

  return (
    <section ref={focusOnOpen} tabIndex={-1} role="region" aria-label={title} className="absolute inset-0 z-50 flex flex-col bg-background outline-none animate-in fade-in-0">
      <header className="window-drag max-md:traffic-lights-space flex h-14 flex-none items-center gap-1 border-b px-3 md:px-4">
        <WindowControls className="md:hidden" />
        <FileText className="mx-1 size-5 flex-none text-muted-foreground" />
        <h2 className="min-w-0 flex-1 truncate font-semibold">{title}</h2>
        <div role="status">
          {newer && (
            <Button
              variant="outline"
              size="sm"
              className="rounded-full"
              onClick={(e) => {
                e.currentTarget.closest("section")?.focus();
                openPage({ fileId: newer.fileId, title: newer.title });
              }}
            >
              Show new version
            </Button>
          )}
        </div>
        <Button variant="ghost" size="icon" className="rounded-full aria-pressed:bg-accent" onClick={() => setChatOpen(!chatOpen)} aria-label="Chat" aria-pressed={chatOpen} title="Chat">
          <MessageCircle className="size-5" />
        </Button>
        {status === "ready" ? (
          <Button variant="ghost" size="icon" className="rounded-full" asChild>
            <a href={`/files/${fileId}?visual=1&theme=${dark ? "dark" : "light"}`} download={`${title}.html`} aria-label="Download" title="Download">
              <Download className="size-5" />
            </a>
          </Button>
        ) : (
          <Button variant="ghost" size="icon" className="rounded-full" disabled aria-label="Download">
            <Download className="size-5" />
          </Button>
        )}
        <Button variant="ghost" size="icon" className="rounded-full" onClick={closePage} aria-label="Close page" title="Close">
          <X className="size-5" />
        </Button>
      </header>
      <VisualCanvas key={fileId} fileId={fileId} title={title} frame="viewer" room={chatOpen ? ROOM_FOR_CHAT : 0} onStatus={setStatus} />
      {chatOpen && <SmallChat thread={thread} />}
    </section>
  );
}

const textOf = (m: Message, bots: Bot[]) => plain(readable(m.parts.map((p) => (p.type === "text" ? cleanDisplayText(p.text).text : "")).join(" "), bots)).trim();

function SmallChat({ thread }: { thread: Thread }) {
  const { bots, messages = [], members, working, multi, title, tint, activeCard, setSelectedCard } = useChat(thread);
  const [open, setOpen] = useState(false);
  const streaming = messages.findLast((m) => m.status === "streaming");
  const last = streaming ?? messages.findLast((m) => m.author === "bot" && textOf(m, bots));
  const bot = bots.find((b) => b.id === last?.botId) ?? members[0];

  return (
    <section
      role="region"
      aria-label={`Chat with ${title}`}
      data-thread-id={thread.id}
      data-accent={tint ? "bot" : undefined}
      style={tint}
      className="absolute inset-x-3 bottom-[max(12px,env(safe-area-inset-bottom))] mx-auto max-w-xl rounded-[28px] border bg-popover shadow-lg animate-in fade-in-0 slide-in-from-bottom-2 md:bottom-5"
    >
      {open && (
        <div className="flex max-h-[45dvh] flex-col-reverse overflow-y-auto rounded-t-[27px] border-b bg-background px-3 pt-4 pb-7" role="log" aria-label="Recent messages">
          <div className="flex flex-col gap-2">
            <MessageList messages={messages.slice(-RECENT)} bots={bots} multi={multi} onSelectOther={(messageId, index) => setSelectedCard({ messageId, index })} />
          </div>
        </div>
      )}
      <div className="relative flex h-11 items-center gap-2 pr-2.5 pl-3.5">
        {streaming ? (
          <WorkingStatus message={streaming} bot={bot} className="min-w-0 flex-1 p-0" />
        ) : (
          <>
            {bot && <BotAvatar shape={bot.shape} color={bot.color} size={28} />}
            <p className="min-w-0 flex-1 truncate text-sm text-muted-foreground">{last ? textOf(last, bots).slice(0, 200) : title}</p>
          </>
        )}
        <Button
          variant="ghost"
          size="icon-xs"
          className="rounded-full text-muted-foreground after:absolute after:inset-0"
          onClick={() => setOpen(!open)}
          aria-label="Recent messages"
          aria-expanded={open}
        >
          <ChevronUp className={cn("size-4 transition-transform", open && "rotate-180")} />
        </Button>
      </div>
      <Composer thread={thread} members={members} working={working} card={activeCard} onClearCard={() => setSelectedCard(null)} className="p-1.5 pt-0 md:p-1.5 md:pt-0" />
    </section>
  );
}
