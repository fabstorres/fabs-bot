import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore, type DependencyList } from "react";
import { wideQuery } from "./store";

/** Load async data whenever `deps` change. `reload` runs the loader again. */
export function useLoad<T>(load: () => Promise<T>, deps: DependencyList) {
  const [state, setState] = useState<{ data?: T; error?: string }>({});
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let live = true;
    load().then(
      (data) => live && setState({ data }),
      (e: Error) => live && setState((s) => ({ data: s.data, error: e.message })),
    );
    return () => {
      live = false;
    };
  }, [...deps, version]);
  return {
    ...state,
    reload: () => setVersion((v) => v + 1),
    update: (change: (data: T) => T) => setState((s) => ({ ...s, data: s.data && change(s.data) })),
  };
}

export function useGone(onLeave: () => void) {
  const gone = useRef(false);
  const leave = useEffectEvent(onLeave);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      leave();
    };
  }, []);
  return gone;
}

/** Listen to a window event while the component is mounted, always calling the latest handler. */
export function useWindowEvent<K extends keyof WindowEventMap>(type: K, handler: (e: WindowEventMap[K]) => void) {
  const onEvent = useEffectEvent(handler);
  useEffect(() => {
    const listener = (e: WindowEventMap[K]) => onEvent(e);
    window.addEventListener(type, listener);
    return () => window.removeEventListener(type, listener);
  }, [type]);
}

export function useNow(everyMs: number) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

function subscribeMinute(onChange: () => void) {
  const timer = setInterval(onChange, 60_000);
  return () => clearInterval(timer);
}

export function useToday() {
  return useSyncExternalStore(subscribeMinute, () => new Date().setHours(0, 0, 0, 0));
}

function subscribeWide(onChange: () => void) {
  const query = wideQuery();
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

export function useWide() {
  return useSyncExternalStore(subscribeWide, () => wideQuery().matches);
}
