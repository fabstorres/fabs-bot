import { expect, test } from "bun:test";
import { blankBot } from "../../shared/templates";
import type { Bot } from "../../shared/types";
import { madeSince } from "./new-bot";

const draft = { ...blankBot, name: "Chief of Staff" };
const bot = (id: string): Bot => ({ ...draft, id, createdAt: 0 });

test("trying again after a lost answer finds the bot the PC already made, not an older one that looks the same", () => {
  const before = new Set(["old"]);
  expect(madeSince(before, [bot("old")], draft)).toBeUndefined();
  expect(madeSince(before, [bot("old"), bot("new")], draft)?.id).toBe("new");
});
