# Alpha 14 verification

The version goes from `0.1.0-alpha.13` to `0.1.0-alpha.14`. Everything this release ships is already merged:

- The Linux app comes with its own server (#177).
- Fabs Bot runs on an always-on Linux PC with no screen, using `--headless`, `--start-at-boot on|off` and `--pair` (#178). This replaces the script-based version from #173, which #175 took out.
- Fixes to the Apps section in Settings → Plugins (#176).

Verified on 2026-12-21 with `.claude/skills/verify-fabs-bot/SKILL.md` on an isolated loopback server (run `release-alpha-14`, scratch database, work root and Claude config, Tailscale HTTPS off):

- Settings → This PC shows `v0.1.0-alpha.14` (`this-pc-version.png` and its ARIA snapshot; the PC name and Tailscale line are masked).
- `/api/host` returns `0.1.0-alpha.14` (`version.json`), and the startup log prints `fabs-bot 0.1.0-alpha.14` (`startup.txt`).
- Doctor confirmed the isolated work root and a fresh web build (`doctor.txt`). The privacy check passed.

This run covers the version bump only, with no bot turns.

The only change is `"version"` in `package.json`. It flows to the startup log, the host API and This PC badge, MCP client and server metadata, the webhook `User-Agent`, and packaged app metadata. `bun.lock` doesn't store the root version.
