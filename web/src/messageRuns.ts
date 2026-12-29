import type { Message } from "../../shared/types";

const PAUSE = 15 * 60_000;

const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();

export function messageRuns(messages: Message[]) {
  const runs: { timeLine: boolean; messages: Message[] }[] = [];
  messages.forEach((m, i) => {
    const before = messages[i - 1];
    const timeLine = !before || m.createdAt - before.createdAt >= PAUSE || !sameDay(m.createdAt, before.createdAt);
    const sameAuthor = m.author === before?.author && m.botId === before.botId;
    if (timeLine || !sameAuthor) runs.push({ timeLine, messages: [m] });
    else runs.at(-1)!.messages.push(m);
  });
  return runs;
}
