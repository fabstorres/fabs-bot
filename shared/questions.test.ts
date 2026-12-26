import { expect, test } from "bun:test";
import { cardAnswer, chosenOptions, customAnswerIndex, isSameAnswer, type QuestionPart } from "./questions";

const multi: QuestionPart = { type: "question", question: "Topics?", options: ["Tech", "Sports", "Science"], multi: true };
const single: QuestionPart = { type: "question", question: "Fruit?", options: ["Mango", "Banana", "Something else"] };

test("a multi-select answer rejects empty, out-of-range or non-integer picks and dedupes the rest in option order", () => {
  for (const options of [undefined, [], [3], [-1], [0.5], ["0"], 1]) expect(cardAnswer(multi, { options })).toBeNull();
  expect(cardAnswer(multi, { option: 0 })).toBeNull();
  expect(cardAnswer(multi, { options: [2, 0, 2] })).toEqual({ fields: { answered: -1, answeredOptions: [0, 2] }, text: "A. Tech\nC. Science" });
});

test("every accepted answer closes the card through answered, which needsYou reads", () => {
  expect(cardAnswer(single, { options: [0] })).toBeNull();
  expect(cardAnswer(single, { option: 1 })?.fields.answered).toBe(1);
  expect(cardAnswer(single, { text: "   " })).toBeNull();
  expect(cardAnswer(multi, { text: " Local news ", options: [0] })).toEqual({ fields: { answered: -1, customAnswer: "Local news" }, text: "Local news" });
  expect(cardAnswer(single, { text: "Kiwi" })?.text).toBe("C. Something else: Kiwi");
});

test("cards saved before multi-select still read back, and a legacy typed reply chose nothing", () => {
  expect(chosenOptions({ ...single, answered: 1 })).toEqual([1]);
  expect(chosenOptions({ ...single, answered: -1 })).toEqual([]);
  expect(customAnswerIndex(single)).toBe(2);
  expect(customAnswerIndex(multi)).toBe(3);
});

test("an answer sent again matches the saved one in any order and spacing, and a different one doesn't", () => {
  const picked = { ...multi, answered: -1, answeredOptions: [0, 2] };
  expect(isSameAnswer(picked, { options: [2, 0] })).toBe(true);
  expect(isSameAnswer(picked, { options: [0] })).toBe(false);
  expect(isSameAnswer(picked, { text: "Tech" })).toBe(false);
  const typed = { ...single, answered: -1, customAnswer: "Kiwi" };
  expect(isSameAnswer(typed, { text: " Kiwi " })).toBe(true);
  expect(isSameAnswer(typed, { option: 0 })).toBe(false);
});
