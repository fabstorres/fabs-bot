import { AppState } from "react-native";
import { create } from "zustand";
import type { ScreenSurface } from "../../shared/types";
import { currentPc } from "./connection";
import { useStore } from "./store";

const ACK = JSON.stringify({ type: "ack" });
const RECONNECT_MS = 2_000;
const PICTURE_EVERY_MS = 100;

export type Frame = { uri: string; from: WebSocket; at: number; free(): void };
export type LivePicture = { frame: Frame | null; seenAt: number | null; live: boolean };
export type LiveScreen = ReturnType<typeof createLiveScreen>;

type NativeBlob = { data: { blobId: string; offset: number }; size: number };

const NOTHING: LivePicture = { frame: null, seenAt: null, live: false };

const blobUri = ({ data, size }: NativeBlob) => `blob:${data.blobId}?offset=${data.offset}&size=${size}`;

const canWatch = () => AppState.currentState !== "background" && useStore.getState().connection === "connected";

export function createLiveScreen(botId: string, surface: ScreenSurface) {
  const usePicture = create<LivePicture>(() => NOTHING);
  const set = usePicture.setState;
  let socket: WebSocket | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let waiting: Frame | null = null;
  let kept: Frame[] = [];

  function connect() {
    const pc = currentPc();
    if (!pc) return;
    const path = surface === "computer" ? "/computer" : "/screen";
    const ws = new WebSocket(`${pc.origin.replace(/^http/, "ws")}${path}?bot=${encodeURIComponent(botId)}`, null, { headers: { Authorization: `Bearer ${pc.token}` } });
    Object.assign(ws, { binaryType: "blob" });
    socket = ws;
    ws.onmessage = ({ data }) => {
      if (typeof data === "string") {
        if ((JSON.parse(data) as { type: string }).type !== "blank") return;
        if (waiting) ws.send(ACK);
        return clear();
      }
      const frame = { uri: blobUri(data), from: ws, at: Date.now(), free: () => data.close() };
      waiting = frame;
      kept.push(frame);
      set({ frame });
    };
    ws.onclose = () => {
      close();
      retry = setTimeout(() => {
        retry = undefined;
        connect();
      }, RECONNECT_MS);
    };
  }

  function close() {
    clearTimeout(retry);
    retry = undefined;
    if (!socket) return;
    socket.onmessage = null;
    socket.onclose = null;
    socket.close();
    socket = null;
    set({ live: false });
  }

  function clear() {
    for (const frame of kept) frame.free();
    kept = [];
    waiting = null;
    set(NOTHING);
  }

  function follow() {
    if (!canWatch()) close();
    else if (!socket && !retry) connect();
  }

  return {
    usePicture,

    watch() {
      const app = AppState.addEventListener("change", follow);
      const forget = useStore.subscribe(follow);
      follow();
      return () => {
        app.remove();
        forget();
        close();
        clear();
      };
    },

    taken(frame: Frame, drawn: boolean) {
      if (frame !== waiting) return;
      waiting = null;
      for (const old of kept) if (old !== frame) old.free();
      kept = [frame];
      set({ seenAt: drawn ? frame.at : null, live: drawn && frame.from === socket });
      setTimeout(() => frame.from === socket && frame.from.send(ACK), Math.max(0, frame.at + PICTURE_EVERY_MS - Date.now()));
    },
  };
}
