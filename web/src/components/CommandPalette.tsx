import { useId, useRef, useState, type ReactNode } from "react";
import { BellDot, Gauge, Keyboard, PanelLeft, Plug, Plus } from "lucide-react";
import type { Bot } from "../../../shared/types";
import { useWide, useWindowEvent } from "../hooks";
import { pcBridge } from "../pcBridge";
import { pressedEnter, pressedShortcut, withMod } from "../shortcuts";
import { closeModal, focusOpener, isConnected, markUnread, openLimits, openModal, openSettings, openThread, startCreating, threadTitle, toggleSidebar, useStore } from "../store";
import { AvatarStack, LiveAvatar } from "./BotAvatar";
import { uncoverChat } from "./DeskPanel";
import { SECTIONS } from "./Settings";
import { openBot, updateChat, useRows } from "./Sidebar";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";

interface Entry {
  id: string;
  label: string;
  icon: ReactNode;
  note?: string;
  about?: string;
  details?: string[];
  keywords?: string;
  disabled?: boolean;
  run(): void;
}

interface Group {
  title: "Chats" | "Actions" | "Settings";
  entries: Entry[];
}

const OPEN_LAYER = "[role=dialog], [role=menu], [data-slot=select-content]";

function useGroups(): Group[] {
  const bots = useStore((s) => s.bots);
  const openChat = useStore((s) => s.threads.find((t) => t.id === s.openThreadId && t.kind !== "backchannel"));
  const online = useStore(isConnected);
  const collapsed = useStore((s) => s.sidebarCollapsed);
  const wide = useWide();
  const { pinned, rest } = useRows();

  const chats = [...pinned, ...rest].map((row): Entry => {
    if (row.kind === "bot") {
      const { bot, threads, pending } = row;
      return {
        id: bot.id,
        label: bot.name,
        icon: <LiveAvatar bot={bot} size={32} />,
        about: [bot.label, bot.role].filter(Boolean).join(" · "),
        details: [bot.label, bot.role, threads[0]?.preview ?? ""],
        disabled: !online && !pending,
        run: () => {
          uncoverChat();
          openBot(bot, pending);
        },
      };
    }
    const { thread } = row;
    const members = thread.memberIds.map((id) => bots.find((b) => b.id === id)).filter((b): b is Bot => !!b);
    return {
      id: thread.id,
      label: threadTitle(thread, bots),
      icon: <AvatarStack bots={members} size={32} />,
      about: ["Group", members.map((b) => b.name).join(", ")].filter(Boolean).join(" · "),
      details: [thread.preview],
      run: () => {
        uncoverChat();
        openThread(thread.id);
      },
    };
  });
  const sharesName = ({ label }: Entry) => chats.filter((c) => c.label.toLowerCase() === label.toLowerCase()).length > 1;

  const actions: Entry[] = [
    {
      id: "new-bot",
      label: "New bot",
      icon: <Plus className="size-5" />,
      run: () => {
        uncoverChat();
        startCreating();
      },
    },
    ...(openChat
      ? [{ id: "mark-unread", label: "Mark as unread", note: threadTitle(openChat, bots), icon: <BellDot className="size-5" />, disabled: !online, run: () => updateChat(markUnread(openChat.id)) }]
      : []),
    { id: "shortcuts", label: "Keyboard shortcuts", icon: <Keyboard className="size-5" />, run: () => openModal({ kind: "shortcuts" }) },
    { id: "connect-apps", label: "Connect apps", icon: <Plug className="size-5" />, run: () => openSettings("plugins") },
    { id: "limits", label: "Limits", icon: <Gauge className="size-5" />, run: openLimits },
    ...(wide ? [{ id: "sidebar", label: collapsed ? "Expand sidebar" : "Collapse sidebar", icon: <PanelLeft className="size-5" />, run: toggleSidebar }] : []),
  ];

  const settings = SECTIONS.map(({ id, label, Icon, keywords }): Entry => ({ id: `settings-${id}`, label, keywords, icon: <Icon className="size-5" />, run: () => openSettings(id) }));

  return [
    { title: "Chats", entries: chats.map((c) => (sharesName(c) ? { ...c, note: c.about } : c)) },
    { title: "Actions", entries: actions },
    { title: "Settings", entries: settings },
  ];
}

const firstNine = (groups: Group[]) =>
  groups
    .filter((g) => g.title !== "Settings")
    .flatMap((g) => g.entries)
    .slice(0, 9);

const contains = (text: string, words: string) => text.toLowerCase().includes(words);

function findEntries(groups: Group[], words: string): Group[] {
  const named = (e: Entry) => contains(e.label, words);
  return groups
    .map((g) => ({
      ...g,
      entries: g.entries
        .filter((e) => contains([e.label, ...(e.details ?? []), e.keywords].join(" "), words))
        .sort((a, b) => Number(named(b)) - Number(named(a))),
    }))
    .filter((g) => g.entries.length > 0)
    .sort((a, b) => Number(b.entries.some(named)) - Number(a.entries.some(named)));
}

function ignoreHeldKey() {
  function onKeyDown(e: KeyboardEvent) {
    if (e.repeat) e.preventDefault();
    else window.removeEventListener("keydown", onKeyDown, true);
  }
  window.addEventListener("keydown", onKeyDown, true);
}

export function CommandPalette() {
  const open = useStore((s) => s.modal?.kind === "palette");
  const groups = useGroups();

  useWindowEvent("keydown", (e) => {
    const shortcut = pressedShortcut(e);
    if (!shortcut || e.defaultPrevented) return;
    if (typeof shortcut === "number" && !pcBridge) return;
    e.preventDefault();
    if (e.repeat || document.querySelector(OPEN_LAYER)) return;
    if (shortcut === "search") openModal({ kind: "palette" });
    else if (shortcut === "shortcuts") openModal({ kind: "shortcuts" });
    else {
      const entry = firstNine(groups)[shortcut - 1];
      if (!entry?.disabled) entry?.run();
    }
  });

  return open ? <Palette groups={groups} /> : null;
}

function Palette({ groups }: { groups: Group[] }) {
  const [query, setQuery] = useState("");
  const [highlighted, setHighlighted] = useState({ id: "", place: 0 });
  const picked = useRef<Entry>(null);
  const listId = useId();
  const optionId = (entry: Entry) => `${listId}-${entry.id}`;
  const words = query.trim().toLowerCase();
  const found = findEntries(groups, words);
  const numbered = firstNine(found);
  const choices = found.flatMap((g) => g.entries).filter((e) => !e.disabled);
  const current = choices.find((e) => e.id === highlighted.id) ?? choices[highlighted.place] ?? choices.at(-1);

  function search(text: string) {
    setQuery(text);
    setHighlighted({ id: "", place: 0 });
  }

  function highlight(id: string) {
    if (id) setHighlighted({ id, place: choices.findIndex((e) => e.id === id) });
  }

  function pick(entry?: Entry) {
    if (!entry || entry.disabled) return;
    picked.current = entry;
    ignoreHeldKey();
    closeModal();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && closeModal()}>
      <DialogContent
        showCloseButton={false}
        className="top-[10dvh] flex max-h-[80dvh] translate-y-0 flex-col gap-0 overflow-hidden rounded-3xl p-0 sm:max-w-xl"
        onKeyDown={(e) => {
          const shortcut = pressedShortcut(e.nativeEvent);
          if (typeof shortcut !== "number") return;
          e.preventDefault();
          pick(numbered[shortcut - 1]);
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          focusOpener();
          picked.current?.run();
        }}
      >
        <DialogTitle className="sr-only">Search</DialogTitle>
        <DialogDescription className="sr-only">Find a chat, an action or a setting.</DialogDescription>
        <Command
          value={current?.id ?? ""}
          onValueChange={highlight}
          onKeyDown={(e) => {
            if (pressedEnter(e.nativeEvent) === "held") e.preventDefault();
          }}
          shouldFilter={false}
          vimBindings={false}
          label="Search"
          className="min-h-0 rounded-none bg-transparent **:data-[slot=command-input-wrapper]:h-14 **:data-[slot=command-input-wrapper]:flex-none **:data-[slot=command-input-wrapper]:px-5"
        >
          <CommandInput asChild value={query} onValueChange={search} placeholder="Search bots, chats, settings…" className="text-base">
            <input aria-activedescendant={current && optionId(current)} />
          </CommandInput>
          <CommandList label="Results" className="max-h-none min-h-0 flex-1 scroll-py-2 p-2">
            {found.map(({ title, entries }) => (
              <CommandGroup key={title} heading={title}>
                {entries.map((entry) => (
                  <PaletteItem key={entry.id} id={optionId(entry)} entry={entry} words={words} number={numbered.indexOf(entry) + 1} onSelect={() => pick(entry)} />
                ))}
              </CommandGroup>
            ))}
            {found.length === 0 && <p className="py-10 text-center text-sm wrap-anywhere text-muted-foreground">Nothing matches "{query}".</p>}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}

function PaletteItem({ id, entry, words, number, onSelect }: { id: string; entry: Entry; words: string; number: number; onSelect(): void }) {
  const { label, icon, details, disabled } = entry;
  const match = contains(`${label} ${entry.note ?? ""}`, words) ? undefined : details?.find((d) => contains(d, words));
  const note = [entry.note, match].filter(Boolean).join(" · ");
  return (
    <CommandItem asChild value={entry.id} disabled={disabled} onSelect={onSelect} className="min-h-12 gap-3 rounded-xl px-3 [&_svg:not([class*='size-'])]:size-full">
      <div id={id}>
        <span className="grid size-8 flex-none place-items-center">{icon}</span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-[15px] font-medium">{label}</span>
          {note && <span className="truncate text-muted-foreground">{note}</span>}
        </span>
        {number > 0 && <Kbd className="flex-none pointer-coarse:hidden">{withMod(String(number))}</Kbd>}
      </div>
    </CommandItem>
  );
}
