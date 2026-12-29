import { expect, test } from "bun:test";
import type { Message } from "../../shared/types";
import { formatTimeLine } from "./api";
import { messageRuns } from "./messageRuns";

const at = (day: number, hour: number, minute: number, second = 0) => new Date(2026, 11, day, hour, minute, second).getTime();

const says = (botId: string, createdAt: number): Message => ({
  id: `${botId}-${createdAt}`,
  threadId: "t",
  seq: createdAt,
  author: "bot",
  botId,
  fromBotId: null,
  parts: [{ type: "text", text: "Hi" }],
  status: "done",
  createdAt,
});

const shape = (messages: Message[]) => messageRuns(messages).map((r) => ({ timeLine: r.timeLine, count: r.messages.length }));

test("a run ends at exactly 15 minutes, not a second before", () => {
  expect(shape([says("a", at(28, 9, 0)), says("a", at(28, 9, 14, 59))])).toEqual([{ timeLine: true, count: 2 }]);
  expect(shape([says("a", at(28, 9, 0)), says("a", at(28, 9, 15))])).toEqual([
    { timeLine: true, count: 1 },
    { timeLine: true, count: 1 },
  ]);
});

test("midnight starts a new time line even when the messages are a minute apart", () => {
  expect(shape([says("a", at(28, 23, 59)), says("a", at(29, 0, 0))])).toEqual([
    { timeLine: true, count: 1 },
    { timeLine: true, count: 1 },
  ]);
});

test("another bot ends a run without a time line", () => {
  expect(shape([says("a", at(28, 9, 0)), says("b", at(28, 9, 1)), says("a", at(28, 9, 2))])).toEqual([
    { timeLine: true, count: 1 },
    { timeLine: false, count: 1 },
    { timeLine: false, count: 1 },
  ]);
});

test("the day in a time line follows the calendar, not the hours passed", () => {
  const now = new Date(2027, 0, 1, 0, 5).getTime();
  expect(formatTimeLine(new Date(2027, 0, 1, 0, 1).getTime(), now)).toStartWith("Today ");
  expect(formatTimeLine(at(31, 0, 1), now)).toStartWith("Yesterday ");
  expect(formatTimeLine(at(30, 23, 59), now)).toContain("2026");
});
