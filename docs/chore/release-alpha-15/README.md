# Alpha 15 verification

The version goes from `0.1.0-alpha.14` to `0.1.0-alpha.15`. Everything this release ships is already merged:

- Bots get their own computer on PCs with Xfce, not only KWin (#225).
- Waiting work is saved and continues after a restart (#198, #209), and after a usage limit resets (#218).
- Antigravity (`agy`) replaces the Gemini CLI, asks before it changes files when a bot is set to ask, and shows its limits (#204, #221, #223).
- Deleted bots stop everywhere and leave nothing behind, and programs left over from before a restart are stopped (#201, #216, #222).
- Plugin sign-ins report failed renewals and keep the newest sign-in (#196, #207).
- The server can pair apps and page long chats, which the iPhone app will use (#192).

Verified on 2026-12-24 with `.claude/skills/verify-fabs-bot/SKILL.md` on an isolated loopback server (run `release-alpha-15`, Tailscale HTTPS off):

- Settings → This PC shows `v0.1.0-alpha.15` (`this-pc-version.png` and its ARIA snapshot; the PC name and Tailscale line are masked).
- `/api/host` returns `0.1.0-alpha.15` (`version.json`), and the startup log prints `fabs-bot 0.1.0-alpha.15` (`startup.txt`).
- Doctor confirmed the isolated work root and a fresh web build (`doctor.txt`). The privacy check passed.

Then the packaged Linux app was run by itself with `--headless`, a minimal environment, and its own port and data (`upgrade.txt`):

- The alpha.14 AppImage made three bots, a chat, a routine and a paired device. The alpha.15 AppImage opened the same data with all of them.
- The bot on the old Gemini CLI moved to Antigravity and asks for a model.
- A Claude Haiku bot still remembered the chat from before the update, and opened a terminal on its own Xfce computer.
- Stopping the app left no process and no mount behind.

Not covered here: `--start-at-boot on` switching a real always-on PC from alpha.14, and the app on a Mac beyond the macOS package check.

The only change is `"version"` in `package.json`. It flows to the startup log, the host API and This PC badge, MCP client and server metadata, the webhook `User-Agent`, and packaged app metadata. `bun.lock` doesn't store the root version.
