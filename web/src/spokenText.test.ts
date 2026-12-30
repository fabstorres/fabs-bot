import { expect, test } from "bun:test";
import { spokenLines } from "./spokenText";

test("spokenLines reads nested lists, tables and line breaks as separate words and leaves code blocks out", () => {
  const markdown = [
    "## The **plan**",
    "",
    "- Buy `beans`",
    "  - from [Hillside](https://example.com)",
    "",
    "First line  \nsecond line",
    "",
    "```ts\nconst secret = 1;\n```",
    "",
    "| Week | Mugs |",
    "| --- | --- |",
    "| One | 12 |",
  ].join("\n");
  expect(spokenLines(markdown)).toEqual(["The plan", "Buy beans", "from Hillside", "First line\nsecond line", "Week, Mugs", "One, 12"]);
  expect(spokenLines("```\nonly code\n```")).toEqual([]);
});
