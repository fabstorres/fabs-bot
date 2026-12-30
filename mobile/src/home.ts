import { useEffect } from "react";
import { Keyboard, Settings } from "react-native";
import { create } from "zustand";
import { onForget, onServerEvent } from "./connection";
import { firstChat, isDirectWith } from "./rows";
import { useStore } from "./store";

function savedChat() {
  const chat: unknown = Settings.get("chat");
  return typeof chat === "string" && chat ? chat : null;
}

export type HomeState = { threadId: string | null; listOpen: boolean; dragging: boolean };

export const useHome = create<HomeState>(() => ({ threadId: savedChat(), listOpen: false, dragging: false }));

export function setListOpen(listOpen: boolean) {
  if (listOpen) Keyboard.dismiss();
  useHome.setState({ listOpen });
}

export const setDragging = (dragging: boolean) => useHome.setState({ dragging });

export function useListMoved(run: () => void) {
  useEffect(
    () =>
      useHome.subscribe((now, before) => {
        if (now.listOpen !== before.listOpen || now.dragging !== before.dragging) run();
      }),
    [run],
  );
}

function choose(threadId: string | null) {
  Settings.set({ chat: threadId ?? "" });
  useHome.setState({ threadId });
}

export function showChat(threadId: string) {
  choose(threadId);
  setListOpen(false);
}

onServerEvent((event) => {
  const { threadId } = useHome.getState();
  if (threadId && event.type !== "hello") return;
  const { bots, threads } = useStore.getState();
  const saved = threads.find((t) => t.id === threadId);
  if (saved && (saved.kind !== "direct" || bots.some((b) => isDirectWith(saved, b.id)))) return;
  choose(firstChat(bots, threads)?.id ?? null);
});

onForget(() => {
  choose(null);
  setDragging(false);
  setListOpen(false);
});
