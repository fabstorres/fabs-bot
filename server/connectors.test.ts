import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Connector } from "../shared/types";

const scratch = mkdtempSync(join(tmpdir(), "fabs-connectors-test-"));
process.env.FABS_DATA_DIR = join(scratch, "data");
process.env.FABS_WORK_ROOT = join(scratch, "work");
const { duplicateName, sameDestination } = await import("../shared/connectors");
const { keepSaved, scrubSecrets } = await import("./connectors");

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
  ...patch,
});

test("a header renamed only by case keeps its saved value under the new casing", () => {
  expect(keepSaved({ authorization: "" }, { Authorization: "Bearer saved-token" }, true)).toEqual({ authorization: "Bearer saved-token" });
  expect(keepSaved({ "X-Other": "" }, { Authorization: "Bearer saved-token" }, true)).toEqual({ "X-Other": "" });
  expect(keepSaved({ token: "" }, { TOKEN: "saved" })).toEqual({ token: "" });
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

test("diagnostics hide saved header and env values but leave short values alone", () => {
  const c = connector({ headers: { Authorization: "Bearer header-secret-123" }, env: { API_KEY: "env-secret-456", DEBUG: "true" } });
  const text = scrubSecrets("sent Bearer header-secret-123, token header-secret-123, key env-secret-456, debug true", [c]);
  expect(text).toBe("sent …, token …, key …, debug true");
});
