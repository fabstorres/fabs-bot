# Alpha 13 verification

The version goes from `0.1.0-alpha.12` to `0.1.0-alpha.13`. This release is meant to ship the Apps section in Settings → Plugins (#172) and the headless always-on server (#173), so merge it after both. It doesn't create or push a git tag before merge.

Verified on 2026-12-20 with `.claude/skills/verify-fabs-bot/SKILL.md` on an isolated loopback server (run `release-alpha-13`, scratch database):

- Settings → This PC shows `v0.1.0-alpha.13` (`this-pc-version.png` and its ARIA snapshot; the PC name and Tailscale line are masked).
- `/api/host` returns `0.1.0-alpha.13` (`version.json`), and the startup log prints `fabs-bot 0.1.0-alpha.13` (`startup.txt`).
- Doctor confirmed the isolated work root and a fresh web build (`doctor.txt`). The privacy check passed.

The only change is `"version"` in `package.json`. It flows to the startup log, the host API and This PC badge, MCP client and server metadata, the webhook `User-Agent`, and packaged app metadata. `bun.lock` doesn't store the root version.
