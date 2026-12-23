import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const scratch = mkdtempSync(join(tmpdir(), "fabs-agy-guard-"));
process.env.FABS_DATA_DIR = join(scratch, "data");
process.env.FABS_WORK_ROOT = join(scratch, "work");
const standIn = join(scratch, "used-up-agy");
writeFileSync(
  standIn,
  `#!/usr/bin/env bun
const soon = new Date(Date.now() + 2 * 3_600_000).toISOString();
const bucket = (window) => ({ window, remaining_fraction: 0, reset_time: soon });
console.log(JSON.stringify({ status: "SUCCESS", command: { name: "usage", data: { groups: [{ name: "Gemini Models", buckets: [bucket("5h"), bucket("weekly")] }] } } }));
`,
);
chmodSync(standIn, 0o755);

const { setSetting } = await import("../../../server/db");
const { blockedUntil, isLimitsProviderId, limitResetsAt, providerLimits } = await import("../../../server/providers/limits");
setSetting("provider.agy", JSON.stringify({ binaryPath: standIn, env: {} }));
const limits = await providerLimits("agy", true);
console.log("isLimitsProviderId(agy):", isLimitsProviderId("agy"));
console.log("agy windows:", limits.windows.map((w) => `${w.group} · ${w.label} ${w.usedPercent}% used`).join(", "));
console.log("blockedUntil(agy limits) would be a reset time:", blockedUntil(limits, "gemini-model") !== null);
console.log("limitResetsAt(agy) for an agy bot:", await limitResetsAt("agy", "gemini-model"));
process.exit(0);
