import { AccessibilityInfo, Alert, AppState } from "react-native";
import { create } from "zustand";
import { closedScreen } from "../../shared/screens";
import type { ScreenSurface } from "../../shared/types";
import { currentPc } from "./connection";
import { apply, useStore } from "./store";

const ACK = JSON.stringify({ type: "ack" });
const TAKE = JSON.stringify({ type: "take" });
const RELEASE = JSON.stringify({ type: "release" });
const RECONNECT_MS = 2_000;
const PICTURE_EVERY_MS = 100;

export type Frame = { uri: string; from: WebSocket; at: number; free(): void };
export type LivePicture = { frame: Frame | null; seenAt: number | null; live: boolean };
export type LiveScreen = ReturnType<typeof createLiveScreen>;
export type Chooser = { id: number; accept: string; multiple: boolean };
export type Input =
  | { type: "mouse"; action: "down" | "up"; button: "left" | "right"; x: number; y: number }
  | { type: "wheel"; x: number; y: number; dx: number; dy: number }
  | { type: "key"; action: "down" | "up"; key: string }
  | { type: "text"; text: string };

type Control = { mine: boolean; chooser: Chooser | null };
type ServerMessage =
  | { type: "hello"; width: number; height: number }
  | { type: "blank" }
  | { type: "control"; mine: boolean }
  | { type: "chooser"; chooser: Chooser | null; error?: string }
  | { type: "pointer" };
type NativeBlob = { data: { blobId: string; offset: number }; size: number };

const NOTHING: LivePicture = { frame: null, seenAt: null, live: false };
const NO_CONTROL: Control = { mine: false, chooser: null };

const blobUri = ({ data, size }: NativeBlob) => `blob:${data.blobId}?offset=${data.offset}&size=${size}`;

const canWatch = () => AppState.currentState !== "background" && useStore.getState().connection === "connected";

export const useScreenState = (botId: string, surface: ScreenSurface) => useStore((s) => (surface === "computer" ? s.computers : s.screens)[botId]) ?? closedScreen(botId);

export function createLiveScreen(botId: string, surface: ScreenSurface, takeOnOpen = false) {
  const usePicture = create<LivePicture>(() => NOTHING);
  const useControl = create<Control>(() => NO_CONTROL);
  const set = usePicture.setState;
  let wantsControl = takeOnOpen;
  let page = { width: 1280, height: 800 };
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
    ws.onopen = () => wantsControl && ws.send(TAKE);
    ws.onmessage = ({ data }) => {
      if (typeof data === "string") return read(JSON.parse(data) as ServerMessage);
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

  function say(text: string) {
    if (socket?.readyState === WebSocket.OPEN) socket.send(text);
  }

  function read(message: ServerMessage) {
    const { mine } = useControl.getState();
    switch (message.type) {
      case "hello":
        page = { width: message.width, height: message.height };
        return;
      case "blank":
        if (waiting) say(ACK);
        if (mine) wantsControl = false;
        setMine(false);
        return clear();
      case "control":
        if (message.mine && !wantsControl) return say(RELEASE);
        wantsControl = message.mine;
        return setMine(message.mine);
      case "chooser":
        if (!mine) return;
        useControl.setState({ chooser: message.chooser });
        if (message.error) Alert.alert("The page didn't get your photo", message.error);
    }
  }

  function setMine(mine: boolean) {
    if (mine === useControl.getState().mine) return;
    useControl.setState({ mine, chooser: null });
    AccessibilityInfo.announceForAccessibility(mine ? "You're in control." : "You're not in control anymore.");
  }

  function showReleased() {
    const { screens, computers } = useStore.getState();
    const state = (surface === "computer" ? computers : screens)[botId];
    if (!state) return;
    const released = { ...state, controller: "bot" as const };
    apply(surface === "computer" ? { type: "computer", computer: released } : { type: "screen", screen: released });
  }

  function close() {
    clearTimeout(retry);
    retry = undefined;
    if (!socket) return;
    socket.onopen = null;
    socket.onmessage = null;
    socket.onclose = null;
    socket.close();
    socket = null;
    set({ live: false });
    setMine(false);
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
    useControl,
    pageSize: () => page,

    watch() {
      const app = AppState.addEventListener("change", follow);
      const forget = useStore.subscribe(follow);
      follow();
      return () => {
        app.remove();
        forget();
        wantsControl = false;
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

    take() {
      wantsControl = true;
      say(TAKE);
    },

    release() {
      wantsControl = false;
      say(RELEASE);
      if (useControl.getState().mine) showReleased();
      setMine(false);
    },

    send(input: Input) {
      if (useControl.getState().mine) say(JSON.stringify(input));
    },

    choose(chooser: Chooser, fileIds: string[]) {
      if (useControl.getState().chooser !== chooser) return;
      useControl.setState({ chooser: null });
      say(JSON.stringify({ type: "choose", id: chooser.id, fileIds }));
    },
  };
}
