import { expect, test } from "bun:test";
import { serviceEnv, unitFile } from "./service";

const env = {
  PATH: "/home/me/.local/bin:/usr/bin",
  FABS_PORT: "4900",
  FABS_DATA_DIR: "/srv/fabs data",
  CODEX_HOME: "/home/me/.codex",
  ANTHROPIC_API_KEY: "sk-ant-secret",
  OPENAI_API_KEY: "sk-secret",
  FABS_WEBHOOK_TOKEN: "hidden",
  HOME: "/home/me",
  EDITOR: "vim",
};

test("the unit carries PATH and Fabs Bot settings, never secrets or unrelated env", () => {
  const { kept, skipped } = serviceEnv(env);
  expect(kept.map(([k]) => k)).toEqual(["CODEX_HOME", "FABS_DATA_DIR", "FABS_PORT", "PATH"]);
  expect(skipped).toEqual(["ANTHROPIC_API_KEY", "FABS_WEBHOOK_TOKEN", "OPENAI_API_KEY"]);
  const text = unitFile({ repo: "/home/me/fabs-bot", bun: "/home/me/.bun/bin/bun", env });
  expect(text).not.toContain("secret");
  expect(text).not.toContain("hidden");
  expect(text).not.toContain("EDITOR");
});

test("the unit rebuilds the web app, then runs the server from the repo and restarts on failure", () => {
  const text = unitFile({ repo: "/home/me/fabs 100%", bun: "/home/me/.bun/bin/bun", env: { FABS_DATA_DIR: "/srv/fabs data" } });
  expect(text).toContain("WorkingDirectory=/home/me/fabs 100%%\n");
  expect(text).toContain('Environment="FABS_DATA_DIR=/srv/fabs data"\n');
  expect(text).toContain('ExecStartPre="/home/me/.bun/bin/bun" run build\n');
  expect(text).toContain('ExecStart="/home/me/.bun/bin/bun" server/index.ts\n');
  expect(text).toContain("Restart=on-failure\n");
  expect(text).toContain("WantedBy=default.target\n");
});
