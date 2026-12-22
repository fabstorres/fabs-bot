import { expect, test } from "bun:test";
import { describeAgyTool } from "./agy";

test("a plugin whose name has underscores keeps its whole name in the tool label", () => {
  const call = { title: "Run mcp_google_drive_search_files?", kind: "other", rawInput: { query: "roadmap" } };
  expect(describeAgyTool(call, ["fabsbot", "google_drive"])).toEqual({ name: "google_drive · search_files", summary: "roadmap" });
});

test("agy's own field names still give a readable summary", () => {
  const call = { title: "Run command", kind: "execute", rawInput: { CommandLine: "touch approved.txt", WaitMsBeforeAsync: 5000, toolSummary: "Create approved.txt" } };
  expect(describeAgyTool(call, ["fabsbot"])).toEqual({ name: "Shell", summary: "touch approved.txt" });
});
