export type HourCycle = "h12" | "h23";

export function clockTime(ms: number, hourCycle?: HourCycle) {
  const sameDay = new Date(ms).toDateString() === new Date().toDateString();
  return new Date(ms).toLocaleString([], { ...(sameDay ? {} : { weekday: "short" }), hour: "numeric", minute: "2-digit", hourCycle });
}

export function at(time: number, run: () => void, step = 60_000) {
  let timer = setTimeout(function tick() {
    const left = time - Date.now();
    if (left > 0) timer = setTimeout(tick, Math.min(left, step));
    else run();
  }, Math.min(Math.max(time - Date.now(), 0), step));
  return () => clearTimeout(timer);
}
