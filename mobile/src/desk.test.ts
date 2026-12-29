import { beforeEach, expect, mock, test } from "bun:test";
import type { Routine, ServerEvent } from "../../shared/types";

type Call = { path: string; resolve(value: unknown): void; reject(error: unknown): void };
type Download = { wanted(): boolean; finish(result?: "gone"): void };

class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

let calls: Call[] = [];
let downloads: Download[] = [];
let alerts: string[] = [];
let pairing = 0;
let session = 0;
const forgotten: (() => void)[] = [];
const listeners: ((event: ServerEvent) => void)[] = [];

mock.module("react-native", () => ({ default: {}, AccessibilityInfo: {}, Alert: { alert: (title: string, text: string) => alerts.push(`${title}: ${text}`) }, AppState: { currentState: "active", addEventListener: () => {} } }));
mock.module("./files", () => ({ default: {}, clearFiles: () => {}, deleteCopy: () => {}, shareDeskFile: (_bot: string, _file: unknown, wanted: () => boolean) => new Promise((finish) => downloads.push({ wanted, finish })) }));
mock.module("./api", () => ({
  default: {},
  ApiError,
  UNREACHABLE: "Can't reach your PC.",
  isPicture: () => false,
  api: (path: string) => new Promise((resolve, reject) => calls.push({ path, resolve, reject })),
}));
mock.module("./connection", () => ({
  default: {},
  currentPc: () => null,
  currentSession: () => {
    const mine = session;
    return () => mine === session;
  },
  currentPairing: () => {
    const mine = pairing;
    return () => mine === pairing;
  },
  newestOnly: () => {
    let last = 0;
    return () => {
      const mine = ++last;
      return () => mine === last;
    };
  },
  onForget: (listener: () => void) => forgotten.push(listener),
  onServerEvent: (listener: (event: ServerEvent) => void) => listeners.push(listener),
  reconnect: () => {},
}));

const { createDesk } = await import("./desk");
const { useStore } = await import("./store");

const drop = () => {
  session++;
  useStore.setState({ connection: "connecting" });
};
const hello = () => {
  session++;
  listeners.forEach((listener) => listener({ type: "hello" } as ServerEvent));
  useStore.setState({ connection: "connected" });
};
const unpair = () => {
  pairing++;
  session++;
  forgotten.forEach((listener) => listener());
};

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
const callTo = (path: string) => calls.findLast((c) => c.path === path)!;
const filesOf = (path: string) => `/api/bots/a/files?path=${encodeURIComponent(path)}`;
const folder = (path: string, ...names: string[]) => ({ path, entries: names.map((name) => ({ name, dir: false, size: 1, path: `${path}/${name}` })) });
const routine = (enabled: boolean): Routine => ({ id: "r1", botId: "a", name: "Brief", cron: "0 8 * * *", prompt: "", threadId: null, enabled, lastRunAt: null, nextRunAt: null });

async function openDesk() {
  const desk = createDesk("a");
  const leave = desk.show();
  callTo(filesOf("")).resolve(folder("", "plan.md"));
  callTo("/api/routines").resolve([routine(true), { ...routine(true), id: "r2", botId: "b" }]);
  await settled();
  return { desk, leave, contents: desk.useContents.getState };
}

beforeEach(() => {
  calls = [];
  downloads = [];
  alerts = [];
  useStore.setState({ connection: "connected" });
});

test("answers that arrive after leaving the page are dropped", async () => {
  const { desk, leave, contents } = await openDesk();
  void desk.refresh();
  leave();
  callTo(filesOf("")).resolve(folder("", "late.md"));
  callTo("/api/routines").resolve([]);
  await settled();
  expect(contents().files.data!.entries.map((e) => e.name)).toEqual(["plan.md"]);
  expect(contents().routines.data!.map((r) => r.id)).toEqual(["r1"]);
});

test("disconnecting empties the page, and late answers neither fill it again nor show an error", async () => {
  const { desk, contents } = await openDesk();
  void desk.refresh();
  void desk.openFolder("notes", "notes");
  void desk.switchRoutine(routine(true), false);
  unpair();
  callTo(filesOf("")).resolve(folder("", "late.md"));
  callTo(filesOf("notes")).reject(new ApiError(0, "Can't reach your PC."));
  callTo("/api/routines").resolve([routine(true)]);
  callTo("/api/routines/r1").reject(new ApiError(0, "Can't reach your PC."));
  await settled();
  expect(contents()).toEqual({ files: {}, opening: false, routines: {}, switching: {}, refreshing: false });
  expect(alerts).toEqual([]);
});

test("a slow folder doesn't replace the one opened after it", async () => {
  const { desk, contents } = await openDesk();
  void desk.openFolder("slow", "slow");
  void desk.openFolder("fast", "fast");
  callTo(filesOf("fast")).resolve(folder("fast"));
  await settled();
  callTo(filesOf("slow")).resolve(folder("slow"));
  await settled();
  expect(contents().files.data!.path).toBe("fast");
});

test("when the open folder was deleted on the PC, coming back online shows the desk's top folder", async () => {
  const { desk, contents } = await openDesk();
  void desk.openFolder("notes", "notes");
  callTo(filesOf("notes")).resolve(folder("notes"));
  await settled();
  void desk.openFile({ name: "old.md", dir: false, size: 1, path: "notes/old.md" });
  hello();
  callTo(filesOf("notes")).reject(new ApiError(404, "no such folder"));
  await settled();
  callTo(filesOf("")).resolve(folder("", "plan.md"));
  await settled();
  expect(downloads[0]!.wanted()).toBe(false);
  expect(contents().files).toEqual({ data: folder("", "plan.md") });
});

test("a folder or a file that was deleted on the PC loads the list again", async () => {
  const { desk, contents } = await openDesk();
  void desk.openFolder("notes", "notes");
  callTo(filesOf("notes")).reject(new ApiError(404, "no such folder"));
  await settled();
  expect(alerts).toEqual(["Can't open notes: This folder isn't on your PC anymore."]);
  callTo(filesOf("")).resolve(folder("", "today.md"));
  await settled();
  expect(contents().files.data).toEqual(folder("", "today.md"));
  void desk.openFile(contents().files.data!.entries[0]!);
  downloads[0]!.finish("gone");
  await settled();
  callTo(filesOf("")).resolve(folder(""));
  await settled();
  expect(contents().files.data).toEqual(folder(""));
});

test("a switch that couldn't be saved goes back, even when the list can't reload", async () => {
  const { desk, contents } = await openDesk();
  const switching = desk.switchRoutine(routine(true), false);
  expect(contents().switching.r1).toBe(false);
  callTo("/api/routines/r1").reject(new ApiError(0, "Can't reach your PC."));
  await settled();
  callTo("/api/routines").reject(new ApiError(0, "Can't reach your PC."));
  await switching;
  expect(contents().switching.r1).toBeUndefined();
  expect(contents().routines.data![0]!.enabled).toBe(true);
  expect(alerts).toEqual(["Couldn't turn off Brief: Can't reach your PC."]);
});

test("a request lost with the connection leaves no error and asks for nothing else", async () => {
  const { desk, contents } = await openDesk();
  void desk.openFolder("notes", "notes");
  callTo(filesOf("notes")).resolve(folder("notes"));
  await settled();
  void desk.refresh();
  drop();
  const asked = calls.length;
  callTo(filesOf("notes")).reject(new ApiError(404, "no such folder"));
  callTo("/api/routines").reject(new ApiError(0, "Can't reach your PC."));
  await settled();
  void desk.openFolder("older", "older");
  hello();
  callTo(filesOf("older")).reject(new ApiError(0, "Can't reach your PC."));
  await settled();
  expect(calls.slice(asked).map((c) => c.path)).toEqual([filesOf("older"), filesOf("notes"), "/api/routines"]);
  expect(contents().files).toEqual({ data: folder("notes") });
  expect(alerts).toEqual([]);
});

test("the spinner stays through a reconnect until the lists have loaded again", async () => {
  const { desk, contents } = await openDesk();
  const refreshed = desk.refresh();
  drop();
  calls.forEach((c) => c.reject(new ApiError(0, "Can't reach your PC.")));
  await refreshed;
  expect(contents().refreshing).toBe(true);
  hello();
  callTo(filesOf("")).resolve(folder("", "plan.md"));
  callTo("/api/routines").resolve([]);
  await settled();
  expect(contents().refreshing).toBe(false);
});

test("pulling down during a reconnect sends nothing, and ends once the PC is back and the lists have loaded", async () => {
  const { desk, contents } = await openDesk();
  drop();
  const asked = calls.length;
  await desk.refresh();
  expect(calls).toHaveLength(asked);
  expect(contents().refreshing).toBe(true);
  hello();
  callTo(filesOf("")).resolve(folder("", "new.md"));
  callTo("/api/routines").resolve([]);
  await settled();
  expect(contents().refreshing).toBe(false);
  expect(contents().files.data).toEqual(folder("", "new.md"));
});

test("a switch or a run during a reconnect says so and never reaches the PC", async () => {
  const { desk, contents } = await openDesk();
  drop();
  const asked = calls.length;
  await desk.switchRoutine(routine(true), false);
  expect(await desk.runRoutine(routine(true))).toBe(false);
  expect(calls).toHaveLength(asked);
  expect(contents().switching).toEqual({});
  const reason = "Still reconnecting to your PC. Try again in a moment.";
  expect(alerts).toEqual([`Couldn't turn off Brief: ${reason}`, `Couldn't run Brief: ${reason}`]);
});

test("a file on its way survives a short reconnect, but not opening another folder, and then doesn't get in that folder's way", async () => {
  const { desk, contents } = await openDesk();
  void desk.openFile(contents().files.data!.entries[0]!);
  drop();
  hello();
  expect(downloads[0]!.wanted()).toBe(true);
  void desk.openFolder("notes", "notes");
  const asked = calls.length;
  expect(downloads[0]!.wanted()).toBe(false);
  downloads[0]!.finish("gone");
  await settled();
  expect(calls).toHaveLength(asked);
  callTo(filesOf("notes")).resolve(folder("notes"));
  await settled();
  expect(contents().files.data!.path).toBe("notes");
});

test.each([
  ["another bot's desk", []],
  ["the same desk again", ["/api/routines"]],
])("late answers of an earlier visit show nothing on %s, but still end the switch", async (where, reads) => {
  const { desk, leave, contents } = await openDesk();
  const working = [desk.openFile(contents().files.data!.entries[0]!), desk.switchRoutine(routine(true), false), desk.runRoutine(routine(true))];
  leave();
  if (where === "the same desk again") desk.show();
  else createDesk("b").show();
  const asked = calls.length;
  expect(downloads[0]!.wanted()).toBe(false);
  downloads[0]!.finish("gone");
  callTo("/api/routines/r1").reject(new ApiError(0, "Can't reach your PC."));
  callTo("/api/routines/r1/run").reject(new ApiError(404, "This routine was deleted."));
  await settled();
  expect(calls.slice(asked).map((c) => c.path)).toEqual(reads);
  calls.slice(asked).forEach((c) => c.resolve([routine(true)]));
  await Promise.all(working);
  expect(alerts).toEqual([]);
  expect(contents().switching.r1).toBeUndefined();
});

test("a file tapped while a folder opens is ignored, and files open again after the folder did, didn't, or was cancelled by a reload", async () => {
  const { desk, contents } = await openDesk();
  const plan = contents().files.data!.entries[0]!;
  const ends = [() => callTo(filesOf("notes")).resolve(folder("notes")), () => callTo(filesOf("notes")).reject(new ApiError(0, "Can't reach your PC.")), hello];
  for (const [i, end] of ends.entries()) {
    void desk.openFolder("notes", "notes");
    void desk.openFile(plan);
    expect(downloads).toHaveLength(i);
    end();
    await settled();
    void desk.openFile(plan);
    expect(downloads).toHaveLength(i + 1);
  }
});

test("a switch answered after coming back leaves the new list alone until it's read again", async () => {
  const { desk, leave, contents } = await openDesk();
  const switching = desk.switchRoutine(routine(true), false);
  leave();
  desk.show();
  callTo("/api/routines").resolve([routine(true)]);
  await settled();
  callTo("/api/routines/r1").resolve(routine(false));
  await settled();
  expect(contents().routines.data).toEqual([routine(true)]);
  callTo("/api/routines").resolve([routine(false)]);
  await switching;
  expect(contents().routines.data).toEqual([routine(false)]);
  expect(contents().switching.r1).toBeUndefined();
});
