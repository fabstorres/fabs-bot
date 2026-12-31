import { useState, type ReactNode, type RefObject } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { Bot, Thread } from "../../../shared/types";
import { api } from "../api";
import { enterThread, openModal, threadTitle, useStore } from "../store";
import { BotAvatar } from "./BotAvatar";
import { Modal } from "./Modal";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";

export function RenameThread({ thread, trigger, onClose }: { thread: Thread; trigger: RefObject<HTMLButtonElement | null>; onClose(): void }) {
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

export function AddBot({ thread, children }: { thread: Thread; children: ReactNode }) {
  const others = useStore((s) => s.bots).filter((b) => !thread.memberIds.includes(b.id));

  function add(bot: Bot) {
    api.post<Thread>(`/api/threads/${thread.id}/members`, { botId: bot.id }).then(
      (chat) => chat.id !== thread.id && enterThread(chat),
      (e: Error) => toast.error(`Couldn't add ${bot.name}`, { description: e.message }),
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        {others.map((b) => (
          <DropdownMenuItem key={b.id} onSelect={() => add(b)}>
            <BotAvatar shape={b.shape} color={b.color} size={18} /> <span className="truncate">{b.name}</span>
          </DropdownMenuItem>
        ))}
        {others.length === 0 && <DropdownMenuItem disabled>Every bot is already in this chat</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function DeleteThreadButton({ thread }: { thread: Thread }) {
  const title = useStore((s) => threadTitle(thread, s.bots));
  const name = thread.kind === "direct" && !thread.title ? `Chat with ${title}` : title;
  return (
    <Button variant="outline" className="rounded-full text-destructive hover:text-destructive" onClick={() => openModal({ kind: "delete", id: thread.id, name })}>
      <Trash2 /> Delete thread
    </Button>
  );
}
