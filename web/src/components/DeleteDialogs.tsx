import { useId, useState, type ReactNode } from "react";
import type { Bot, Thread } from "../../../shared/types";
import { api } from "../api";
import { apply, chatPlace, closeModal, focusChat, threadTitle, useStore } from "../store";
import { BotAvatar } from "./BotAvatar";
import { Modal } from "./Modal";
import { Button } from "@/components/ui/button";

interface Closing {
  onDeleted(): void;
  onClose(): void;
  onClosed(): void;
}

function DeleteDialog({ name, path, children, onDeleted, onClose, onClosed }: Closing & { name: string; path: string; children: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function remove() {
    setBusy(true);
    setError("");
    try {
      await api.del(path);
      onDeleted();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal
      title={`Delete “${name}”?`}
      onClose={() => !busy && onClose()}
      onCloseAutoFocus={(e) => {
        e.preventDefault();
        onClosed();
      }}
    >
      <div className="flex flex-col gap-4">
        {children}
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

function DeleteThread({ thread, ...closing }: Closing & { thread: Thread }) {
  const bots = useStore((s) => s.bots);
  const members = thread.memberIds.map((id) => bots.find((b) => b.id === id)).filter((b): b is Bot => !!b);
  const listId = useId();
  return (
    <DeleteDialog name={threadTitle(thread, bots)} path={`/api/threads/${thread.id}`} {...closing}>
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
    </DeleteDialog>
  );
}

function DeleteBot({ bot, ...closing }: Closing & { bot: Bot }) {
  return (
    <DeleteDialog name={bot.name} path={`/api/bots/${bot.id}`} {...closing}>
      <p className="text-muted-foreground">You lose this bot, your chat with it, its routines and its saved secrets. This can't be undone.</p>
      <p className="text-muted-foreground">Its group chats stay, and so does its work on disk.</p>
    </DeleteDialog>
  );
}

export function DeleteChat({ id }: { id: string }) {
  const bot = useStore((s) => s.bots.find((b) => b.id === id));
  const thread = useStore((s) => s.threads.find((t) => t.id === id));
  const opener = useStore((s) => s.modalOpener);
  const row = thread && thread.kind !== "group" ? thread.memberIds[0]! : id;
  const [place] = useState(() => chatPlace(row));
  const closing = { onClose: closeModal, onClosed: () => (opener?.isConnected ? opener.focus() : focusChat(row, place)) };
  if (bot) return <DeleteBot bot={bot} onDeleted={() => apply({ type: "bot.deleted", botId: id })} {...closing} />;
  return thread ? <DeleteThread thread={thread} onDeleted={() => apply({ type: "thread.deleted", threadId: id })} {...closing} /> : null;
}
