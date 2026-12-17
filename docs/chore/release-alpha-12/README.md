# Alpha 12 verification

The version advances from `0.1.0-alpha.11` to `0.1.0-alpha.12` on top of the latest `main` (including merged PRs #129–#135). This standalone bump follows the existing alpha sequence and does not create or push a git tag before merge.

Verified on 2026-12-16 with `.claude/skills/verify-fabs-bot/SKILL.md`, using an isolated loopback server (`FABS_VERIFY_HOME` at `$XDG_RUNTIME_DIR/fabs-verify-alpha-12`), scratch database, and separate Electron profile:

- The actual Electron app opened the starter conversation showing the centered header pill and unified window controls (`01-desktop.png` and its ARIA snapshot).
- Clicking Settings → This PC displayed `v0.1.0-alpha.12` (`02-this-pc.png` and its ARIA snapshot).
- `/api/host` returned `0.1.0-alpha.12`, matching the visible badge (`version.json`), and the server startup log reported `fabs-bot 0.1.0-alpha.12` (`startup.txt`).
- Doctor confirmed the isolated work root, fresh web build, running desktop app, and browser connection (`doctor.txt`).
- The harness privacy check passed (`privacy-check.txt`). Both screenshots were visually inspected; PC and peer identities are masked. The version snapshot covers the badge only, as required by the skill's pairing/version recipe.
- Cleanup stopped the isolated desktop app and server and preserved the evidence.

The only runtime change is `"version"` in `package.json`. Its consumers include the server startup log (`server/index.ts`), host API and Settings badge (`server/index.ts` → Settings → This PC), MCP server/client metadata (`server/mcp.ts`, `server/oauth.ts`, `server/providers/codex.ts`, `server/providers/limits.ts`), outgoing webhook `User-Agent` (`server/webhook.ts`), and packaged app metadata. Dependencies, schemas, and application logic are unchanged; `bun.lock` does not store the root version.

Verification installed dependencies in this worktree with `bun install --frozen-lockfile`. The skill built the web and desktop bundles to run the actual Electron app. Agent turns, remote pairing, outgoing webhooks, and packaged installers were not exercised for this metadata-only bump.
