import { create } from "zustand";
import type { Bot, BotStatus, ScreenState, ServerEvent, Thread } from "../../shared/types";

export type Phase = "starting" | "unpaired" | "paired";
export type Connection = "connecting" | "connected" | "offline";

interface State {
  phase: Phase;
  hostname: string | null;
  version: string | null;
  connection: Connection;
  offlineShown: boolean;
  loaded: boolean;
  bots: Bot[];
  statuses: Record<string, BotStatus>;
  threads: Thread[];
  screens: Record<string, ScreenState>;
  computers: Record<string, ScreenState>;
  chromium: boolean;
  pairing: boolean;
  notice: string | null;
}

export const EMPTY = {
  hostname: null,
  version: null,
  connection: "connecting",
  offlineShown: false,
  loaded: false,
  bots: [],
  statuses: {},
  threads: [],
  screens: {},
  computers: {},
  chromium: true,
} satisfies Partial<State>;

export const useStore = create<State>(() => ({ ...EMPTY, phase: "starting", pairing: false, notice: null }));

const set = useStore.setState;
const get = useStore.getState;

function upsert<T extends { id: string }>(list: T[], item: T): T[] {
  const i = list.findIndex((x) => x.id === item.id);
  if (i < 0) return [...list, item];
  const next = list.slice();
  next[i] = item;
  return next;
}

const deletedBots = new Set<string>();
export const wasDeleted = (botId: string) => deletedBots.has(botId);
const byBot = <T extends { botId: string }>(list: T[]) => Object.fromEntries(list.map((x) => [x.botId, x]));

export function apply(e: ServerEvent) {
  switch (e.type) {
    case "hello":
      return set({ bots: e.bots, statuses: byBot(e.statuses), threads: e.threads, screens: byBot(e.screens), computers: byBot(e.computers), chromium: e.chromium, loaded: true });
    case "bot":
      return wasDeleted(e.bot.id) ? undefined : set({ bots: upsert(get().bots, e.bot) });
    case "bot.deleted":
      deletedBots.add(e.botId);
      return set({ bots: get().bots.filter((b) => b.id !== e.botId) });
    case "status":
      return set({ statuses: { ...get().statuses, [e.status.botId]: e.status } });
    case "thread":
      return set({ threads: upsert(get().threads, e.thread).sort((a, b) => b.updatedAt - a.updatedAt) });
    case "thread.deleted":
      return set({ threads: get().threads.filter((t) => t.id !== e.threadId) });
    case "screen":
      return set({ screens: { ...get().screens, [e.screen.botId]: e.screen } });
    case "computer":
      return set({ computers: { ...get().computers, [e.computer.botId]: e.computer } });
  }
}

const GRACE_MS = 2_000;
let graceTimer: ReturnType<typeof setTimeout> | undefined;

export function setConnection(connection: Connection) {
  const { connection: was, offlineShown } = get();
  if (connection === was && (connection !== "connecting" || offlineShown || graceTimer)) return;
  clearTimeout(graceTimer);
  graceTimer = undefined;
  if (connection === "connecting") {
    graceTimer = setTimeout(() => {
      graceTimer = undefined;
      set({ offlineShown: true });
    }, GRACE_MS);
  }
  set({ connection, offlineShown: connection === "offline" });
}

export function reset(state: Partial<State>) {
  clearTimeout(graceTimer);
  graceTimer = undefined;
  deletedBots.clear();
  set({ ...EMPTY, ...state });
}

export const busyCount = (s: State) => Object.values(s.statuses).filter((b) => b.state === "thinking" || b.state === "working").length;
