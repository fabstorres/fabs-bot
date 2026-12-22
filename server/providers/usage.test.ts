import { expect, test } from "bun:test";
import { claudeEnv, claudeUsage } from "./claude";
import { codexUsage } from "./codex";

test("Claude and Codex usage normalize to the same uncached inputTokens, so hit rates compare across providers", () => {
  const claude = claudeUsage({
    usage: { input_tokens: 200, cache_read_input_tokens: 800, cache_creation_input_tokens: 0, output_tokens: 50 },
    total_cost_usd: 0.01,
  });
  const codex = codexUsage({ usage: { input_tokens: 1000, cached_input_tokens: 800, output_tokens: 50 } });
  expect(claude).toEqual({ inputTokens: 200, cacheReadTokens: 800, cacheWriteTokens: 0, outputTokens: 50, costUsd: 0.01 });
  expect(codex).toEqual({ inputTokens: 200, cacheReadTokens: 800, cacheWriteTokens: 0, outputTokens: 50, costUsd: null });
});

test("Codex cached tokens above its input total are clamped, never producing negative uncached input", () => {
  expect(codexUsage({ usage: { input_tokens: 100, cached_input_tokens: 400, output_tokens: 5 } })).toEqual({
    inputTokens: 0,
    cacheReadTokens: 100,
    cacheWriteTokens: 0,
    outputTokens: 5,
    costUsd: null,
  });
});

test("missing, partial or garbage usage payloads read as zero tokens and unknown cost", () => {
  const empty = { inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, costUsd: null };
  expect(claudeUsage({})).toEqual(empty);
  expect(codexUsage({})).toEqual(empty);
  expect(claudeUsage({ usage: { input_tokens: -3, cache_read_input_tokens: Number.NaN, output_tokens: "9" }, total_cost_usd: Infinity })).toEqual(empty);
  expect(codexUsage({ usage: { cached_input_tokens: 50 } })).toEqual(empty);
});

test("Claude runs skip inherited claude.ai MCP servers unless the user's provider env opts back in", () => {
  expect(claudeEnv({ FOO: "1" })).toEqual({ ENABLE_CLAUDEAI_MCP_SERVERS: "false", FOO: "1" });
  expect(claudeEnv({ ENABLE_CLAUDEAI_MCP_SERVERS: "true" })).toEqual({ ENABLE_CLAUDEAI_MCP_SERVERS: "true" });
});
