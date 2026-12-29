import { Alert } from "react-native";
import { create } from "zustand";
import type { Routine } from "../../shared/types";
import { api, ApiError } from "./api";
import { currentSession, newestOnly, onForget, onServerEvent } from "./connection";
import { shareDeskFile } from "./files";
import { connected, notConnected, pullDown, showLoaded, type Loaded } from "./loading";

export type Entry = { name: string; dir: boolean; size: number; path: string };
type Folder = { path: string; entries: Entry[] };
type Contents = { files: Loaded<Folder>; opening: boolean; routines: Loaded<Routine[]>; switching: Record<string, boolean | undefined>; refreshing: boolean };
type Visit = { botId: string; load(): Promise<void>; loadRoutines(): Promise<void>; clear(): void };
export type Desk = ReturnType<typeof createDesk>;

const NOTHING: Contents = { files: {}, opening: false, routines: {}, switching: {}, refreshing: false };

const isGone = (e: unknown) => e instanceof ApiError && e.status === 404;

let shown: Visit | null = null;

function currentVisit() {
  const visit = shown;
  return () => visit !== null && shown === visit;
}

onServerEvent((e) => {
  if (e.type === "hello") void shown?.load();
});

onForget(() => {
  shown?.clear();
  shown = null;
});

export function createDesk(botId: string) {
  const useContents = create<Contents>(() => NOTHING);
  const { setState: set, getState: get } = useContents;
  const nextLoad = newestOnly();
  const nextFiles = newestOnly();
  const nextRoutines = newestOnly();
  const nextFolder = newestOnly();
  let sameFolder = nextFolder();

  function reading(next: () => () => boolean) {
    const session = currentSession();
    const latest = next();
    const here = currentVisit();
    return () => session() && latest() && here();
  }

  function changeFolder() {
    sameFolder = nextFolder();
    set({ opening: true });
  }

  const readFolder = (path: string) => api<Folder>(`/api/bots/${botId}/files?path=${encodeURIComponent(path)}`);

  function loadFiles() {
    const current = reading(nextFiles);
    const path = get().files.data?.path;
    const files = readFolder(path ?? "").catch((e: unknown) => {
      if (!path || !isGone(e) || !current()) throw e;
      changeFolder();
      return readFolder("");
    });
    return showLoaded(files, (change) => set((s) => ({ files: { ...s.files, ...change }, opening: false })), current);
  }

  function loadRoutines() {
    const current = reading(nextRoutines);
    const routines = api<Routine[]>("/api/routines").then((all) => all.filter((r) => r.botId === botId));
    return showLoaded(routines, (change) => set((s) => ({ routines: { ...s.routines, ...change } })), current);
  }

  async function load() {
    const session = currentSession();
    const latest = nextLoad();
    await Promise.all([loadFiles(), loadRoutines()]);
    if (session() && latest()) set({ refreshing: false });
  }

  return {
    useContents,

    show() {
      const visit = { botId, load, loadRoutines, clear: () => set(NOTHING) };
      shown = visit;
      if (connected()) void load();
      return () => {
        if (shown === visit) shown = null;
      };
    },

    refresh: () => pullDown(set, load),

    async openFolder(path: string, name: string) {
      changeFolder();
      const current = reading(nextFiles);
      try {
        const data = await readFolder(path);
        if (current()) set({ files: { data }, opening: false });
      } catch (e) {
        if (!current()) return;
        set({ opening: false });
        Alert.alert(`Can't open ${name}`, isGone(e) ? "This folder isn't on your PC anymore." : (e as Error).message);
        if (isGone(e)) await loadFiles();
      }
    },

    async openFile(file: Entry) {
      if (get().opening) return;
      const here = currentVisit();
      const inFolder = sameFolder;
      const wanted = () => here() && inFolder();
      if ((await shareDeskFile(botId, file, wanted)) === "gone" && wanted()) await loadFiles();
    },

    async switchRoutine({ id, name }: Routine, enabled: boolean) {
      const failed = (reason: string) => Alert.alert(`Couldn't turn ${enabled ? "on" : "off"} ${name}`, reason);
      const setSwitching = (value?: boolean) => set({ switching: { ...get().switching, [id]: value } });
      const problem = notConnected();
      if (problem) return failed(problem);
      const here = currentVisit();
      setSwitching(enabled);
      try {
        const saved = await api<Routine>(`/api/routines/${id}`, { method: "PATCH", body: { enabled } });
        if (here()) set({ routines: { data: get().routines.data?.map((r) => (r.id === id ? saved : r)) } });
      } catch (e) {
        if (here()) failed((e as Error).message);
      }
      setSwitching();
      if (shown?.botId === botId) await shown.loadRoutines();
    },

    async runRoutine({ id, name }: Routine) {
      const failed = (reason: string) => {
        Alert.alert(`Couldn't run ${name}`, reason);
        return false;
      };
      const problem = notConnected();
      if (problem) return failed(problem);
      const here = currentVisit();
      try {
        await api(`/api/routines/${id}/run`, { method: "POST" });
        return here();
      } catch (e) {
        if (!here()) return false;
        failed((e as Error).message);
        if (isGone(e)) await loadRoutines();
        return false;
      }
    },
  };
}
