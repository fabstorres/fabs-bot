import { UNREACHABLE } from "./api";
import { useStore, type Connection } from "./store";

export type Loaded<T> = { data?: T; problem?: string };

export function unreachable({ connection, offlineShown }: { connection: Connection; offlineShown: boolean }) {
  if (connection === "offline") return "This iPhone is offline.";
  return offlineShown ? UNREACHABLE : null;
}

export function notConnected() {
  const state = useStore.getState();
  return state.connection === "connected" ? null : (unreachable(state) ?? "Still reconnecting to your PC. Try again in a moment.");
}

export async function showLoaded<T>(request: Promise<T>, show: (change: Loaded<T>) => void, current: () => boolean) {
  show({ problem: undefined });
  const loaded = await request.then(
    (data) => ({ data }),
    (e: Error) => ({ problem: e.message }),
  );
  if (current()) show(loaded);
}
