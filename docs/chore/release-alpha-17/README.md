# Alpha 17 verification

The version goes from `0.1.0-alpha.16` to `0.1.0-alpha.17`, and the iPhone app goes to 0.1.0 (17). Everything this release ships is already merged:

- **Chats:** search with Ctrl+K (#300), an Unread line (#313), pins and a right-click menu (#289), message buttons (#297), grouped bubbles and time lines (#288), a drawer for groups (#302), and question steps (#295).
- **Bots and their work:** pages in the whole chat area (#318), more than one account per app (#320), link previews that are off by default (#322), new shapes (#315), and faces that look at the pointer (#290).
- **iPhone app:** #268, #270, #274 to #279, #303, #309, #310.
- **Fixes:** control of a bot's screen after a reconnect (#287), and deleting a chat from its header (#327).

Verified on 2026-12-30 with `.claude/skills/verify-fabs-bot/SKILL.md` on an isolated loopback server (run `release-alpha-17`, Tailscale HTTPS off):

- Settings → This PC shows `v0.1.0-alpha.17` (`this-pc-version.png` and its ARIA snapshot; the PC name and Tailscale line are masked).
- `/api/host` returns `0.1.0-alpha.17` (`version.json`), and the startup log prints `fabs-bot 0.1.0-alpha.17` (`startup.txt`).
- Doctor confirmed the isolated work root and a fresh web build (`doctor.txt`). The privacy check passed.
- Expo gives the iPhone app `CFBundleShortVersionString` 0.1.0 and `CFBundleVersion` 17 (`iphone-version.txt`).

**Update from alpha.14 and from alpha.16** (`upgrade.txt`), with the packaged Linux app run by itself with `--headless`, a minimal environment, and its own port and data:

- Each older AppImage made bots, a chat, a group, a routine, a connected app and a paired device. The alpha.17 AppImage opened both sets of data with all of them, also after a second start, and the paired device was still signed in.
- A Claude Haiku bot still remembered the chat from before the update.
- Stopping the app left no process and no mount behind.

Not covered here: the Mac app in use (CI builds the package), the iPhone app on a real iPhone, a real update of an always-on PC, and `bun run package:linux`'s tar.gz.

The changes are `"version"` in `package.json`, `ios.buildNumber` in `mobile/app.json`, and the example in the README. The PC's version flows to the startup log, the host API and This PC badge, MCP client and server metadata, the webhook `User-Agent`, and packaged app metadata.
