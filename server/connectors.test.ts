import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Connector } from "../shared/types";

const scratch = mkdtempSync(join(tmpdir(), "fabs-connectors-test-"));
process.env.FABS_DATA_DIR = join(scratch, "data");
process.env.FABS_WORK_ROOT = join(scratch, "work");
const { duplicateName, matchApp, sameDestination } = await import("../shared/connectors");
const { CONNECTOR_PRESETS } = await import("../shared/templates");
const { keepSaved, scrubSecrets, withoutValues } = await import("./connectors");

const connector = (patch: Partial<Connector>): Connector => ({
  id: "c1",
  name: "Test",
  preset: "custom",
  kind: "http",
  command: "",
  args: [],
  env: {},
  url: "https://mcp.example.com/mcp",
  headers: {},
  createdAt: 0,
  ...patch,
});

test("a header renamed only by case keeps its saved value under the new casing and drops unsaved blanks", () => {
  expect(keepSaved({ authorization: "" }, { Authorization: "Bearer saved-token" }, true)).toEqual({ authorization: "Bearer saved-token" });
  expect(keepSaved({ "X-Other": "" }, { Authorization: "Bearer saved-token" }, true)).toEqual({});
  expect(keepSaved({ token: "" }, { TOKEN: "saved" })).toEqual({});
  expect(withoutValues(connector({ headers: { Authorization: "Bearer x", Empty: "" } })).headers).toEqual({ Authorization: "" });
});

test("header duplicates differ only by case, env duplicates must match exactly", () => {
  expect(duplicateName(["Authorization", "authorization"], true)).toBe("authorization");
  expect(duplicateName(["TOKEN", "token"])).toBeNull();
});

test("a new URL origin or command is a new destination, a new path is not", () => {
  const http = connector({});
  expect(sameDestination(http, { kind: "http", command: "", url: "https://mcp.example.com/v2/mcp" })).toBe(true);
  expect(sameDestination(http, { kind: "http", command: "", url: "https://evil.example.net/mcp" })).toBe(false);
  const stdio = connector({ kind: "stdio", command: "bunx", url: "" });
  expect(sameDestination(stdio, { kind: "stdio", command: "other-binary", url: "" })).toBe(false);
});

test("diagnostics hide auth tokens of any length and long saved values while leaving ordinary short values alone", () => {
  const c = connector({
    headers: { Authorization: "Bearer abc123", "X-Api-Key": "k123" },
    env: { API_KEY: "env-secret-456", DEBUG: "true" },
  });
  const text = scrubSecrets("sent Bearer abc123, token abc123, hdr k123, key env-secret-456, debug true", [c]);
  expect(text).toBe("sent …, token …, hdr …, key …, debug true");
});

test("an app request prefers a plugin's own name over a preset, refuses two plugins of one service, and never matches custom", () => {
  const mail = connector({ id: "m", name: "Gmail", preset: "custom" });
  expect(matchApp("gmail", [mail], CONNECTOR_PRESETS)).toEqual({ connector: mail, preset: undefined });
  const work = connector({ id: "w", name: "Work mail", preset: "gmail" });
  const home = connector({ id: "h", name: "Home mail", preset: "gmail" });
  expect(matchApp("Gmail", [work, home], CONNECTOR_PRESETS)).toEqual({ ambiguous: ["Work mail", "Home mail"] });
  expect(matchApp(" GOOGLE CALENDAR ", [], CONNECTOR_PRESETS)).toEqual({ preset: CONNECTOR_PRESETS.find((p) => p.preset === "gcal") });
  expect(matchApp("custom", [], CONNECTOR_PRESETS)).toBeNull();
});
