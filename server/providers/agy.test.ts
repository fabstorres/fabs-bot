import { expect, test } from "bun:test";
import { describeAgyTool } from "./agy";

test("a plugin whose name has underscores keeps its whole name in the tool label", () => {
  const call = { title: "Run mcp_google_drive_search_files?", kind: "other", rawInput: { query: "roadmap" } };
  expect(describeAgyTool(call, ["fabsbot", "google_drive"])).toEqual({ name: "google_drive · search_files", summary: "roadmap" });
});
