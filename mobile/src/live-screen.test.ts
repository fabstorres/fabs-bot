import { afterAll, beforeEach, expect, jest, mock, test } from "bun:test";

type Handler = ((event: { data: unknown }) => void) | null;

class FakeSocket {
  static OPEN = 1;
  readyState = 1;
  sent: string[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: Handler = null;
  onclose: (() => void) | null = null;
  constructor(
    readonly url: string,
    _protocols: null,
    readonly options: { headers: Record<string, string> },
  ) {
    sockets.push(this);
  }
  send(text: string) {
    this.sent.push(text);
  }
  close() {
    this.closed = true;
  }
}

let sockets: FakeSocket[] = [];
let freed: string[] = [];
const app = { currentState: "active", listeners: new Set<() => void>() };
const RealSocket = globalThis.WebSocket;

mock.module("react-native", () => ({
  default: {},
  AccessibilityInfo: { announceForAccessibility: () => {} },
  Alert: { alert: () => {} },
  AppState: {
    get currentState() {
      return app.currentState;
    },
    addEventListener: (_: string, listener: () => void) => {
      app.listeners.add(listener);
      return { remove: () => app.listeners.delete(listener) };
    },
  },
}));
mock.module("./connection", () => ({
  default: {},
  currentPc: () => ({ origin: "http://pc:4800", token: "secret" }),
  currentPairing: () => () => true,
  currentSession: () => () => true,
  newestOnly: () => () => () => true,
  onForget: () => {},
  onServerEvent: () => {},
  reconnect: () => {},
}));

const { createLiveScreen } = await import("./live-screen");
const { useStore } = await import("./store");

const picture = (name: string) => ({ data: { blobId: name, offset: 0 }, size: 3, close: () => freed.push(name) });
const latest = () => sockets.at(-1)!;
const setApp = (state: string) => {
  app.currentState = state;
  app.listeners.forEach((listener) => listener());
};

beforeEach(() => {
  sockets = [];
  freed = [];
  app.currentState = "active";
  jest.useFakeTimers();
  Object.assign(globalThis, { WebSocket: FakeSocket });
  useStore.setState({ connection: "connected" });
});

afterAll(() => {
  jest.useRealTimers();
  Object.assign(globalThis, { WebSocket: RealSocket });
});

test("the next picture is asked for once, only after this one is drawn, and drawn-over pictures are freed", () => {
  const live = createLiveScreen("a", "browser");
  const leave = live.watch();
  latest().onmessage!({ data: '{"type":"hello"}' });
  latest().onmessage!({ data: picture("one") });
  const one = live.usePicture.getState().frame!;
  expect(one.uri).toBe("blob:one?offset=0&size=3");
  expect(latest().sent).toEqual([]);
  live.taken(one, true);
  live.taken(one, true);
  expect(latest().sent).toEqual([]);
  jest.advanceTimersByTime(100);
  expect(latest().sent).toEqual(['{"type":"ack"}']);
  latest().onmessage!({ data: picture("two") });
  expect(freed).toEqual([]);
  live.taken(live.usePicture.getState().frame!, true);
  expect(freed).toEqual(["one"]);
  leave();
});

test("a picture that can't be drawn still asks for the next one, but doesn't count as seen", () => {
  const live = createLiveScreen("a", "computer");
  const leave = live.watch();
  latest().onmessage!({ data: picture("broken") });
  live.taken(live.usePicture.getState().frame!, false);
  jest.advanceTimersByTime(100);
  expect(latest().sent).toHaveLength(1);
  expect(live.usePicture.getState().seenAt).toBeNull();
  leave();
});

test("the screen is only watched with the app in front and the PC connected, and never after leaving", () => {
  const live = createLiveScreen("a", "browser");
  const leave = live.watch();
  setApp("background");
  expect(latest().closed).toBe(true);
  setApp("active");
  expect(sockets).toHaveLength(2);
  useStore.setState({ connection: "connecting" });
  expect(latest().closed).toBe(true);
  jest.advanceTimersByTime(10_000);
  expect(sockets).toHaveLength(2);
  useStore.setState({ connection: "connected" });
  expect(sockets).toHaveLength(3);
  latest().onclose!();
  jest.advanceTimersByTime(1_900);
  expect(sockets).toHaveLength(3);
  jest.advanceTimersByTime(200);
  expect(sockets).toHaveLength(4);
  latest().onclose!();
  leave();
  jest.advanceTimersByTime(10_000);
  setApp("active");
  expect(sockets).toHaveLength(4);
});

test("a picture drawn after its connection was replaced doesn't ask the new one for more", () => {
  const live = createLiveScreen("a", "browser");
  const leave = live.watch();
  latest().onmessage!({ data: picture("old") });
  const old = live.usePicture.getState().frame!;
  setApp("background");
  setApp("active");
  live.taken(old, true);
  jest.advanceTimersByTime(100);
  expect(sockets.flatMap((s) => s.sent)).toEqual([]);
  leave();
});

test("leaving while the next picture is being held back asks for nothing", () => {
  const live = createLiveScreen("a", "browser");
  const leave = live.watch();
  latest().onmessage!({ data: picture("one") });
  live.taken(live.usePicture.getState().frame!, true);
  leave();
  jest.advanceTimersByTime(100);
  expect(latest().sent).toEqual([]);
});

test("when only the picture's connection drops, the last one gets old at once and is live again with the next one drawn", () => {
  const live = createLiveScreen("a", "browser");
  const leave = live.watch();
  const now = () => live.usePicture.getState();
  latest().onmessage!({ data: picture("one") });
  live.taken(now().frame!, true);
  const { frame, seenAt } = now();
  expect(now().live).toBe(true);
  for (let i = 0; i < 2; i++) {
    latest().onclose!();
    jest.advanceTimersByTime(2_000);
    expect(now()).toEqual({ frame, seenAt, live: false });
  }
  latest().onmessage!({ data: picture("two") });
  expect(now()).toMatchObject({ seenAt, live: false });
  live.taken(now().frame!, true);
  expect(now().live).toBe(true);
  expect(now().seenAt).toBeGreaterThan(seenAt!);
  leave();
});

test("leaving frees every picture that's left, once, and a short loss of the connection keeps the last one", () => {
  const live = createLiveScreen("a", "browser");
  const leave = live.watch();
  latest().onmessage!({ data: picture("one") });
  live.taken(live.usePicture.getState().frame!, true);
  latest().onclose!();
  jest.advanceTimersByTime(2_000);
  expect(freed).toEqual([]);
  latest().onmessage!({ data: picture("two") });
  const two = live.usePicture.getState().frame!;
  leave();
  live.taken(two, true);
  expect(freed).toEqual(["one", "two"]);
  expect(live.usePicture.getState()).toEqual({ frame: null, seenAt: null, live: false });
});

test("once the PC says the screen closed, its last picture is gone, and one that was never drawn still asks for the next", () => {
  const live = createLiveScreen("a", "browser");
  const leave = live.watch();
  latest().onmessage!({ data: picture("one") });
  live.taken(live.usePicture.getState().frame!, true);
  latest().onmessage!({ data: '{"type":"blank"}' });
  expect(live.usePicture.getState()).toEqual({ frame: null, seenAt: null, live: false });
  latest().onmessage!({ data: picture("undrawn") });
  latest().onmessage!({ data: '{"type":"blank"}' });
  expect(freed).toEqual(["one", "undrawn"]);
  jest.advanceTimersByTime(100);
  expect(latest().sent).toEqual(['{"type":"ack"}', '{"type":"ack"}']);
  leave();
});

const TAKE = '{"type":"take"}';
const RELEASE = '{"type":"release"}';
const tell = (message: object) => latest().onmessage!({ data: JSON.stringify(message) });

test("control is asked for by itself only once, not after a dropped connection or a return to the app", () => {
  const live = createLiveScreen("a", "browser", true);
  const leave = live.watch();
  latest().onopen!();
  expect(latest().sent).toEqual([TAKE]);
  tell({ type: "control", mine: true });
  latest().onclose!();
  expect(live.useControl.getState().mine).toBe(false);
  jest.advanceTimersByTime(2_000);
  latest().onopen!();
  expect(latest().sent).toEqual([]);
  live.take();
  tell({ type: "control", mine: true });
  setApp("background");
  setApp("active");
  latest().onopen!();
  expect(latest().sent).toEqual([]);
  leave();
});

test("control can't be taken again before the PC confirmed it has it back, so the late answer cancels nothing", async () => {
  const live = createLiveScreen("a", "browser");
  const leave = live.watch();
  live.take();
  tell({ type: "control", mine: true });
  const confirmed = live.release();
  live.take();
  expect(live.useControl.getState()).toMatchObject({ mine: false, releasing: true });
  expect(latest().sent).toEqual([TAKE, RELEASE]);
  tell({ type: "control", mine: false });
  expect(await confirmed).toBe(true);
  live.take();
  tell({ type: "control", mine: true });
  expect(live.useControl.getState()).toMatchObject({ mine: true, releasing: false });
  const lost = live.release();
  latest().onclose!();
  expect(await lost).toBe(false);
  leave();
});

test("a screen that closes before the PC answers isn't confirmed as handed back, and closing the view after handing back changes nothing", async () => {
  const live = createLiveScreen("a", "browser");
  const leave = live.watch();
  live.take();
  tell({ type: "control", mine: true });
  const closed = live.release();
  tell({ type: "blank" });
  expect(await closed).toBe(false);
  live.take();
  tell({ type: "control", mine: true });
  const tapped = live.release();
  tell({ type: "control", mine: false });
  expect(await tapped).toBe(true);
  expect(await live.release()).toBe(true);
  expect(latest().sent).toEqual([TAKE, RELEASE, TAKE, RELEASE]);
  leave();
});

test("handing back that still waits for the chat can't end control taken after it, and isn't confirmed if the PC ended control first", async () => {
  const live = createLiveScreen("a", "browser");
  const leave = live.watch();
  let found = () => {};
  const handBack = () => {
    live.take();
    tell({ type: "control", mine: true });
    return live.release(new Promise<void>((resolve) => (found = resolve)));
  };
  const first = handBack();
  void live.release();
  live.take();
  expect(live.useControl.getState()).toMatchObject({ mine: false, releasing: true });
  expect(latest().sent).toEqual([TAKE]);
  found();
  await Promise.resolve();
  expect(latest().sent).toEqual([TAKE, RELEASE]);
  tell({ type: "control", mine: false });
  expect(await first).toBe(true);
  const takenBack = handBack();
  tell({ type: "control", mine: false });
  expect(await takenBack).toBe(false);
  live.take();
  tell({ type: "control", mine: true });
  found();
  await Promise.resolve();
  expect(latest().sent).toEqual([TAKE, RELEASE, TAKE, TAKE]);
  expect(live.useControl.getState()).toMatchObject({ mine: true, releasing: false });
  leave();
});

test("control granted after the user already gave it up is never shown", () => {
  const live = createLiveScreen("a", "browser");
  const leave = live.watch();
  live.take();
  void live.release();
  tell({ type: "control", mine: true });
  expect(live.useControl.getState()).toMatchObject({ mine: false, releasing: true });
  tell({ type: "control", mine: false });
  expect(live.useControl.getState()).toMatchObject({ mine: false, releasing: false });
  leave();
});

test("taps and keys are only sent while this phone has control", () => {
  const live = createLiveScreen("a", "browser");
  const leave = live.watch();
  const type = () => live.send({ type: "text", text: "a" });
  type();
  live.take();
  type();
  expect(latest().sent).toEqual([TAKE]);
  tell({ type: "control", mine: true });
  type();
  expect(latest().sent).toEqual([TAKE, '{"type":"text","text":"a"}']);
  tell({ type: "control", mine: false });
  type();
  expect(latest().sent).toHaveLength(2);
  leave();
});

test("a screen that closes while in control ends it, though the PC only says it went blank", () => {
  const live = createLiveScreen("a", "browser");
  const leave = live.watch();
  live.take();
  tell({ type: "control", mine: true });
  tell({ type: "chooser", chooser: { id: 1, accept: "", multiple: false } });
  tell({ type: "blank" });
  expect(live.useControl.getState()).toEqual({ mine: false, releasing: false, chooser: null });
  leave();
});

test("a photo for a request the page has already replaced is not sent", () => {
  const live = createLiveScreen("a", "browser");
  const leave = live.watch();
  live.take();
  tell({ type: "control", mine: true });
  tell({ type: "chooser", chooser: { id: 1, accept: "", multiple: false } });
  const first = live.useControl.getState().chooser!;
  tell({ type: "chooser", chooser: { id: 2, accept: "", multiple: false } });
  live.choose(first, ["f1"]);
  expect(latest().sent).toEqual([TAKE]);
  live.choose(live.useControl.getState().chooser!, ["f2"]);
  expect(latest().sent).toEqual([TAKE, '{"type":"choose","id":2,"fileIds":["f2"]}']);
  leave();
});
