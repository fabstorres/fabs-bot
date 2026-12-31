import { useId, useState, type ReactNode } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { Bot, Thread } from "../../../shared/types";
import { api } from "../api";
import { enterThread, openModal, threadTitle, useStore } from "../store";
import { BotAvatar } from "./BotAvatar";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function SavedField({ label, value, placeholder, save }: { label: string; value: string; placeholder: string; save(value: string): Promise<unknown> }) {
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
