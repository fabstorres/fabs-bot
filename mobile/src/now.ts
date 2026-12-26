import { useCallback, useSyncExternalStore } from "react";

export function useNow(everyMs: number) {
  const onTick = useCallback(
    (update: () => void) => {
      const timer = setInterval(update, everyMs);
      return () => clearInterval(timer);
    },
    [everyMs],
  );
  return useSyncExternalStore(onTick, () => Math.floor(Date.now() / everyMs) * everyMs);
}
