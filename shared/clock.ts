export function clockTime(ms: number, now = Date.now()) {
  const sameDay = new Date(ms).toDateString() === new Date(now).toDateString();
  return new Date(ms).toLocaleString([], { ...(sameDay ? {} : { weekday: "short" }), hour: "numeric", minute: "2-digit" });
}
