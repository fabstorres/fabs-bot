import { expect, test } from "bun:test";
import type { Connector } from "../../../shared/types";
import { appRow, type AppRow } from "./Apps";

const saved = (name: string, preset: string): AppRow => ({ name, source: "fabs", status: "added", connector: { id: name, name, preset } as Connector });

test("a tile is claimed only by its own preset or a whole CLI alias, never by a name that merely contains it", () => {
  expect(appRow("github", [{ name: "githubmetrics", source: "codex", status: "enabled" }])).toBeUndefined();
  expect(appRow("gmail", [{ name: "Gmail分析", source: "codex", status: "enabled" }])).toBeUndefined();
  expect(appRow("github", [saved("GitHub", "custom")])).toBeUndefined();
  expect(appRow("gdrive", [{ name: "google-drive", source: "claude", status: "connected" }])?.source).toBe("claude");
  expect(appRow("github", [{ name: "github", source: "codex", status: "enabled" }, saved("Work GitHub", "github")])?.source).toBe("fabs");
});
