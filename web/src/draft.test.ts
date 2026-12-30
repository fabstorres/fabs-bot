import { expect, test } from "bun:test";
import type { Message } from "../../shared/types";
import { type Card, checkDraft, type Target } from "./draft";

const setOf = (id: string, ...answered: boolean[]) =>
  ({ id, parts: answered.map((done, i) => ({ type: "question", question: `Question ${i}`, options: ["Yes", "No"], setId: id, ...(done && { answered: 0 }) })) }) as unknown as Message;
const on = (message: Message, index: number) => ({ message, index });
const about = (messageId: string, index: number) => ({ messageId, index });
const open = setOf("a", false, false);
const [firstDone, lastDone] = [setOf("a", true, false), setOf("a", false, true)];

const cases: [string, Target, Card, boolean, number | null][] = [
  ["a normal message", null, null, true, null],
  ["an answer to the question on screen", about("a", 0), on(open, 0), true, 0],
  ["Skip or Back under a draft", about("a", 0), on(open, 1), false, 1],
  ["another bot's card", about("b", 0), on(open, 0), false, 0],
  ["a card that was closed", about("a", 0), null, false, null],
  ["a question that came up while typing", null, on(open, 0), false, 0],
  ["a question answered elsewhere that is still on screen", about("a", 0), on(firstDone, 0), false, 1],
  ["a last question answered elsewhere", about("a", 1), on(lastDone, 1), false, 1],
];

test.each(cases)("a draft is only sent for what it was written for: %s", (_, target, card, send, now) => {
  const checked = checkDraft(target, card, !!card);
  expect([checked.send, checked.now?.index ?? null]).toEqual([send, now]);
});

test("a message to another bot can leave from an answered last question", () => {
  expect(checkDraft(about("a", 1), on(lastDone, 1), false).send).toBe(true);
});
