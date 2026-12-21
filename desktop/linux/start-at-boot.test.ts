import { expect, test } from "bun:test";
import { unitFile } from "./start-at-boot";

test("systemd doesn't read spaces, percent signs, quotes or backslashes in a path as syntax", () => {
  const unit = unitFile('/apps/50% "new" \\ bots/fabs-bot', { FABS_DATA_DIR: "/data/100% mine" }, false);
  expect(unit).toContain('ExecStart="/apps/50%% \\"new\\" \\\\ bots/fabs-bot" --always-on\n');
  expect(unit).toContain('Environment="FABS_DATA_DIR=/data/100%% mine"\n');
});
