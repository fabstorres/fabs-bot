import { AccessibilityInfo, Alert, AppState } from "react-native";
import { create } from "zustand";
import { closedScreen } from "../../shared/screens";
import type { ScreenSurface } from "../../shared/types";
import { currentPc } from "./connection";
import { useStore } from "./store";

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

type Control = { mine: boolean; releasing: boolean; chooser: Chooser | null };
type ServerMessage =
  | { type: "hello"; width: number; height: number }
  | { type: "blank" }
  | { type: "control"; mine: boolean }
  | { type: "chooser"; chooser: Chooser | null; error?: string }
  | { type: "pointer" };
type NativeBlob = { data: { blobId: string; offset: number }; size: number };

const NOTHING: LivePicture = { frame: null, seenAt: null, live: false };
const NO_CONTROL: Control = { mine: false, releasing: false, chooser: null };

const blobUri = ({ data, size }: NativeBlob) => `blob:${data.blobId}?offset=${data.offset}&size=${size}`;

const canWatch = () => AppState.currentState !== "background" && useStore.getState().connection === "connected";

export const useScreenState = (botId: string, surface: ScreenSurface) => useStore((s) => (surface === "computer" ? s.computers : s.screens)[botId]) ?? closedScreen(botId);

export function createLiveScreen(botId: string, surface: ScreenSurface, takeOnOpen = false) {
  const usePicture = create<LivePicture>(() => NOTHING);
  const useControl = create<Control>(() => NO_CONTROL);
  const set = usePicture.setState;
  let asking = takeOnOpen;
  let released: ((confirmed: boolean) => void) | undefined;
  let releaseSent = false;
  let handedBack = Promise.resolve(false);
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
    ws.onopen = () => asking && ws.send(TAKE);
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
    const { mine, releasing } = useControl.getState();
    switch (message.type) {
      case "hello":
        page = { width: message.width, height: message.height };
        return;
      case "blank":
        if (waiting) say(ACK);
        setMine(false);
        endRelease(false);
        return clear();
      case "control":
        if (releasing) return message.mine ? undefined : endRelease(releaseSent);
        asking = false;
        if (message.mine) handedBack = Promise.resolve(false);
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

  function endRelease(confirmed: boolean) {
    useControl.setState({ releasing: false });
    released?.(confirmed);
    released = undefined;
  }

  function close() {
    clearTimeout(retry);
    retry = undefined;
    asking = false;
    if (!socket) return;
    socket.onopen = null;
    socket.onmessage = null;
    socket.onclose = null;
    socket.close();
    socket = null;
    set({ live: false });
    setMine(false);
    endRelease(false);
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
      if (useControl.getState().releasing) return;
      asking = true;
      say(TAKE);
    },

    release(after?: Promise<unknown>) {
      const mayHaveControl = asking || useControl.getState().mine;
      asking = false;
      if (!mayHaveControl || socket?.readyState !== WebSocket.OPEN) return handedBack;
      useControl.setState({ releasing: true });
      setMine(false);
      handedBack = new Promise<boolean>((resolve) => {
        const send = () => {
          if (released !== resolve) return;
          releaseSent = true;
          say(RELEASE);
        };
        released = resolve;
        releaseSent = false;
        if (after) void after.then(send, send);
        else send();
      });
      return handedBack;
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
