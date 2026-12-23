import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const scratch = mkdtempSync(join(tmpdir(), "fabs-limits-test-"));
process.env.FABS_DATA_DIR = join(scratch, "data");
process.env.FABS_WORK_ROOT = join(scratch, "work");
const { agyLimits, blockedUntil, claudeUsage, codexUsage, wakeSlot } = await import("./limits");
const { claudeLimitReset } = await import("./claude");

test("a Claude window without utilization is left out instead of reading as 0% used", () => {
  const usage = claudeUsage({
    rate_limits_available: true,
    rate_limits: { five_hour: { utilization: null, resets_at: null }, seven_day: { utilization: 40, resets_at: "2026-11-03T12:00:00+00:00" } },
  });
  expect(usage.windows.map((w) => w.id)).toEqual(["seven_day"]);
});

test("a Codex free plan without window durations reads its primary window as monthly", () => {
  const usage = codexUsage({ rateLimits: { planType: "free", primary: { usedPercent: 10 }, secondary: null } });
  expect(usage.windows).toEqual([{ id: "primary", label: "Monthly", usedPercent: 10, durationMins: 30 * 24 * 60 }]);
});

test("Codex prefers the codex limit over the top-level snapshot", () => {
  const usage = codexUsage({
    rateLimits: { limitId: "other", primary: { usedPercent: 90, windowDurationMins: 300 } },
    rateLimitsByLimitId: { codex: { limitId: "codex", primary: { usedPercent: 20, windowDurationMins: 300 } } },
  });
  expect(usage.windows.map((w) => w.usedPercent)).toEqual([20]);
});

test("agy's share left turns into the share used, clamped to 0-100, and a window without a number is left out", () => {
  const bucket = (window: string, remaining_fraction?: unknown) => ({ window, remaining_fraction, reset_time: "2026-12-29T16:01:18Z" });
  const usage = agyLimits({
    command: {
      data: {
        groups: [
          { name: "Gemini Models", buckets: [bucket("weekly", 0.25), bucket("5h", 1.4)] },
          { name: "Claude and GPT models", buckets: [bucket("weekly", -0.2), bucket("5h")] },
          { name: "Other", buckets: [bucket("weekly", "0.5"), bucket("daily", 0.5)] },
        ],
      },
    },
  });
  expect(usage.windows.map((w) => [w.group, w.label, w.usedPercent])).toEqual([
    ["Gemini Models", "Session", 0],
    ["Gemini Models", "Weekly", 75],
    ["Claude and GPT models", "Weekly", 100],
  ]);
});

test("a bot waits for the latest used-up window that applies to its model, and not at all while extra usage or credits are left", () => {
  const now = Date.parse("2026-12-22T12:00:00Z");
  const hours = (n: number) => now + n * 3_600_000;
  const windows = [
    { id: "five_hour", label: "Session", usedPercent: 100, resetsAt: hours(2) },
    { id: "seven_day", label: "Weekly", usedPercent: 100, resetsAt: hours(30) },
    { id: "seven_day_Opus", label: "Weekly · Opus", usedPercent: 100, resetsAt: hours(50) },
  ];
  const limits = { provider: "claude" as const, status: "ok" as const, checkedAt: now, windows };
  expect(blockedUntil(limits, "claude-haiku-5-5", now)).toBe(hours(30));
  expect(blockedUntil(limits, "claude-opus-5-5", now)).toBe(hours(50));
  expect(blockedUntil(limits, "", now)).toBe(hours(30));
  expect(blockedUntil({ ...limits, credits: "12.50" }, "claude-haiku-5-5", now)).toBeNull();
  expect(blockedUntil({ ...limits, windows: [...windows, { id: "extra_usage", label: "Extra usage", usedPercent: 40 }] }, "claude-haiku-5-5", now)).toBeNull();
});

test("Claude's rejected limit resets with the latest window it rejected, not the one it names on top", () => {
  const info = {
    status: "rejected",
    resetsAt: 1_798_012_800,
    rateLimitType: "five_hour",
    unifiedWindows: {
      five_hour: { utilization: 1, resetsAt: 1_798_012_800, status: "rejected" },
      seven_day: { utilization: 1, resetsAt: 1_798_545_600, status: "rejected" },
    },
  };
  expect(claudeLimitReset(info)).toBe(1_798_545_600_000);
  expect(claudeLimitReset({ ...info, unifiedWindows: { ...info.unifiedWindows, seven_day: { utilization: 0.4, resetsAt: 1_798_545_600, status: "allowed" } } })).toBe(1_798_012_800_000);
});

test("a bot continues 30 s after its reset, moved on only by waits closer than 30 s, never by a later one", () => {
  const reset = Date.parse("2026-12-22T12:00:00Z");
  const now = reset - 60_000;
  expect(wakeSlot(reset, [reset + 2 * 86_400_000], now)).toBe(reset + 30_000);
  expect(wakeSlot(reset, [reset + 50_000, reset + 30_000], now)).toBe(reset + 80_000);
  expect(wakeSlot(reset - 3_600_000, [], now)).toBe(now + 30_000);
});
