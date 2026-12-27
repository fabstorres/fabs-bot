import { UNREACHABLE } from "./api";
import { reconnect } from "./connection";
import { useStore, type Connection } from "./store";

export type Loaded<T> = { data?: T; problem?: string };

export function unreachable({ connection, offlineShown }: { connection: Connection; offlineShown: boolean }) {
  if (connection === "offline") return "This iPhone is offline.";
  return offlineShown ? UNREACHABLE : null;
}

export const connected = () => useStore.getState().connection === "connected";

export const notConnected = () => (connected() ? null : (unreachable(useStore.getState()) ?? "Still reconnecting to your PC. Try again in a moment."));

export async function pullDown(set: (change: { refreshing: boolean }) => void, load: () => Promise<void>) {
  set({ refreshing: true });
  reconnect();
  if (connected()) await load();
}

export async function showLoaded<T>(request: Promise<T>, show: (change: Loaded<T>) => void, current: () => boolean) {
  show({ problem: undefined });
  const loaded = await request.then(
    (data) => ({ data }),
    (e: Error) => ({ problem: e.message }),
  );
  if (current()) show(loaded);
}
