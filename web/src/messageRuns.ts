import type { Message } from "../../shared/types";

const PAUSE = 15 * 60_000;

const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();

export function messageRuns(messages: Message[], unreadFrom?: string) {
  const runs: { unread: boolean; timeLine: boolean; messages: Message[] }[] = [];
  messages.forEach((m, i) => {
    const before = messages[i - 1];
    const unread = m.id === unreadFrom;
    const timeLine = !before || m.createdAt - before.createdAt >= PAUSE || !sameDay(m.createdAt, before.createdAt);
    const sameAuthor = m.author === before?.author && m.botId === before.botId;
    if (unread || timeLine || !sameAuthor) runs.push({ unread, timeLine, messages: [m] });
    else runs.at(-1)!.messages.push(m);
  });
  return runs;
}
