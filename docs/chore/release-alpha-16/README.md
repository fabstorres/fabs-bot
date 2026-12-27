# Alpha 16 verification

The version goes from `0.1.0-alpha.15` to `0.1.0-alpha.16`, and the iPhone app gets a version that goes with it: 0.1.0 (16). Everything this release ships is already merged:

- Bots can run on Cursor with a Cursor or Grok subscription. You sign in under Settings → Providers (#227, #264).
- "Ask" bots also ask before they start a program on their computer, and Allow cards show the whole command (#264).
- The iPhone app has its list of bots, chats, New bot, PC and settings, and a bot's desk with its live screen (#194, #199, #251, #256, #262). This is the first release with everything the app needs from the PC.

Verified on 2026-12-26 with `.claude/skills/verify-fabs-bot/SKILL.md` on an isolated loopback server (run `release-alpha-16`, Tailscale HTTPS off):

- Settings → This PC shows `v0.1.0-alpha.16` (`this-pc-version.png` and its ARIA snapshot; the PC name and Tailscale line are masked).
- `/api/host` returns `0.1.0-alpha.16` (`version.json`), and the startup log prints `fabs-bot 0.1.0-alpha.16` (`startup.txt`).
- Doctor confirmed the isolated work root and a fresh web build (`doctor.txt`). The privacy check passed.
- Expo gives the iPhone app `CFBundleShortVersionString` 0.1.0 and `CFBundleVersion` 16 (`iphone-version.txt`). Apple's page for [CFBundleVersion](https://developer.apple.com/documentation/bundleresources/information-property-list/cfbundleversion) allows one to three whole numbers with periods, so 16.1 works too, and it counts as higher than 16.

Then the packaged Linux app was run by itself with `--headless`, a minimal environment, and its own port and data.

**Update from alpha.14 and from alpha.15** (`upgrade.txt`):

- Each older AppImage made bots, a chat, a routine and a paired device. The alpha.16 AppImage opened both sets of data with all of them, and the paired device was still signed in.
- A Claude Haiku bot still remembered the chat from before the update.
- Stopping the app left no process and no mount behind.

**What the iPhone app asks the PC for** (`iphone-client.txt`): the app's own code from `mobile/src` ran on this PC against the packaged app, with stand-ins for the iPhone's own modules, Tailscale and Claude.

- It paired with a link and got a token. With only that token it read the bots, a chat page by page, the settings, a bot's desk, and the live picture of a bot's browser and computer.
- Without the token, with a made-up one, or after the PC removed the device, the PC answers 401.

**Cursor** (`cursor-sign-in.txt`): in the packaged app, `Sign in` starts and gives a link to cursor.com, and `Cancel` goes back to signed out and leaves nothing running.

In a Cursor chat from before the update, the first message may answer that the old session is gone and ask you to send it again, which then starts a new session with the whole chat. This comes from reading the code (`server/providers/cursor.ts`), not from a live Cursor chat.

Not covered here: a finished Cursor sign-in and a Cursor bot's turn in the packaged app, the app on a real iPhone, the Mac app, and `--start-at-boot on` switching a real always-on PC to this version.

The changes are `"version"` in `package.json`, `ios.buildNumber` in `mobile/app.json`, and the README. The PC's version flows to the startup log, the host API and This PC badge, MCP client and server metadata, the webhook `User-Agent`, and packaged app metadata. `bun.lock` doesn't store the root version.
