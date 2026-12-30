import { memo, type ReactNode, useCallback, useRef, useState } from "react";
import { Copy, Ellipsis, Hash, Volume2, VolumeOff } from "lucide-react";
import { toast } from "sonner";
import { writeOutMentions } from "../../../shared/mentions";
import type { Message } from "../../../shared/types";
import { formatTimeLine } from "../api";
import { useToday } from "../hooks";
import { readAloud, stopReading, useCanReadAloud, useReading } from "../readAloud";
import { spokenLines } from "../spokenText";
import { useStore } from "../store";
import { copyToClipboard } from "./CodeBlock";
import { Button } from "@/components/ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "@/components/ui/context-menu";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export const touch = window.matchMedia("(pointer: coarse)");

async function copy(what: string, text: string) {
  if (await copyToClipboard(text)) toast.success(`${what} copied`);
  else toast.error(`Couldn't copy the ${what.toLowerCase()}`);
}

type RowProps = { message: Message; markdown: string; mine: boolean };

export const MessageActions = memo(function MessageActions({ near, ...row }: RowProps & { near: boolean }) {
  const [focused, setFocused] = useState(false);
  const [open, setOpen] = useState(false);
  if (near || open) return <ActionRow {...row} startFocused={focused} startOpen={open} />;
  return (
    <button
      className="sr-only"
      aria-label="More"
      aria-haspopup="menu"
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onClick={() => setOpen(true)}
    />
  );
});

function ActionRow({ message, markdown, mine, startFocused, startOpen }: RowProps & { startFocused: boolean; startOpen: boolean }) {
  const clicked = useRef<HTMLElement | null>(null);
  const stopWhenGone = useCallback(() => () => {
    if (useReading.getState().messageId === message.id) stopReading();
  }, [message.id]);

  function returnFocus(e: Event) {
    if (!clicked.current) return;
    e.preventDefault();
    clicked.current.focus({ focusVisible: false });
  }

  return (
    <TooltipProvider delayDuration={300}>
      <div
        ref={stopWhenGone}
        role="group"
        aria-label="Message actions"
        className={cn(
          "message-actions pointer-events-none z-10 flex opacity-0 group-hover/message:pointer-events-auto group-hover/message:opacity-100 group-has-focus-visible/message:opacity-100 has-[[aria-expanded=true]]:opacity-100",
          mine ? "[position-area:left_span-top]" : "[position-area:right_span-top]",
        )}
      >
        <DropdownMenu defaultOpen={startOpen}>
          <Tooltip>
            <TooltipTrigger asChild onFocus={(e) => !e.currentTarget.matches(":focus-visible") && e.preventDefault()}>
              <DropdownMenuTrigger asChild onPointerDown={(e) => (clicked.current = e.currentTarget)} onKeyDown={() => (clicked.current = null)}>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  className="rounded-full text-muted-foreground aria-expanded:bg-accent"
                  aria-label="More"
                  autoFocus={startFocused}
                >
                  <Ellipsis className="size-4" />
                </Button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent>
              <SentTime at={message.createdAt} />
            </TooltipContent>
          </Tooltip>
          <DropdownMenuContent align={mine ? "end" : "start"} className="w-48" onCloseAutoFocus={returnFocus}>
            <MenuItems message={message} markdown={markdown} Item={DropdownMenuItem} />
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </TooltipProvider>
  );
}

export function BubbleMenu({ message, markdown, near, children }: { message: Message; markdown: string; near: boolean; children: ReactNode }) {
  if (!touch.matches) return children;
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild disabled={message.status === "streaming"}>
        {children}
      </ContextMenuTrigger>
      {near && (
        <ContextMenuContent className="w-48" aria-label="More">
          <MenuItems message={message} markdown={markdown} Item={ContextMenuItem} />
        </ContextMenuContent>
      )}
    </ContextMenu>
  );
}

function MenuItems({ message, markdown, Item }: { message: Message; markdown: string; Item: typeof DropdownMenuItem | typeof ContextMenuItem }) {
  const canRead = useCanReadAloud();
  const reading = useReading((s) => s.messageId === message.id);
  const bots = useStore((s) => s.bots);
  const text = writeOutMentions(markdown, bots);
  const lines = spokenLines(text);
  return (
    <>
      {text && (
        <Item onSelect={() => void copy("Message", text)}>
          <Copy /> Copy
        </Item>
      )}
      <Item onSelect={() => void copy("Message ID", message.id)}>
        <Hash /> Copy message ID
      </Item>
      {reading ? (
        <Item onSelect={stopReading}>
          <VolumeOff /> Stop reading
        </Item>
      ) : (
        canRead &&
        lines.length > 0 && (
          <Item onSelect={() => readAloud(message.id, lines)}>
            <Volume2 /> Read aloud
          </Item>
        )
      )}
    </>
  );
}

function SentTime({ at }: { at: number }) {
  return <time dateTime={new Date(at).toISOString()}>{formatTimeLine(at, useToday())}</time>;
}
