<img src="web/public/icon.svg" width="64" height="64" alt="">

# Fabs Bot

A team of always-on agents that live on your PC and use it as their workplace. They run on the agent CLIs you already have (Claude Code, Codex, and others), and you reach them from your phone or laptop over Tailscale.

It's laid out like Grok Bot: a sidebar of bots, a chat with the one you picked, and a desk panel with its files and routines. Each bot has a role, a desk folder, plugins, and routines. You can watch them work, see them message each other, and step in when one needs you.

## Run it

On Linux, open the Fabs Bot package: run the AppImage, which needs only FUSE 3 (a fresh Fedora has it), or unpack the `.tar.gz` and run `fabs-bot` inside it, which needs no FUSE. Both hold the same app. It starts Fabs Bot's server on this PC, then opens the app on *This PC*. Quitting the app stops the server it started. Contributors: see [Building](#building).

The server listens on `127.0.0.1` and on this PC's Tailscale IP. It never listens on your LAN. To pair a phone or laptop, open the app on the PC, tap *This PC*, choose *Pair a device*, and scan the QR code with your phone (the phone must be on your tailnet). Each pairing link works once and expires after 5 minutes. Every paired device gets its own sign-in and shows up under *Paired devices*, where *Remove* signs out just that device.

### Tailscale HTTPS

Optional, and off until you turn it on: *This PC → Tailscale HTTPS*. It serves the app at `https://<pc>.<tailnet>.ts.net:8443`, which turns on the mic and lets you install the app to your home screen. Every device still pairs once: scan the QR code or open the pairing link, which uses the `https://` address while this is on. An app installed to the home screen may need to pair again on its own. Fabs Bot never treats Tailscale's login header as proof of who you are.

Under the hood it runs `tailscale serve --bg --https=8443 http://127.0.0.1:4801`, and turning it off runs `tailscale serve --https=8443 off`. That HTTPS port is the only serve setting Fabs Bot ever touches:

- It never uses 443, so other apps' Tailscale HTTPS (for example one already on `:443`) keeps working.
- If another app already holds 8443, Fabs Bot refuses and changes nothing. Pick a free port with `FABS_TAILSCALE_SERVE_PORT`.
- Requests through HTTPS arrive on their own loopback port (`FABS_PORT + 1`). There they are never treated as coming from this PC, and the bots' MCP endpoint is refused.

### Desktop app

The desktop app is a window onto a Fabs Bot server: this PC's, or another PC's on your tailnet. Run it on your laptop to work with the bots on your PC:

1. On the PC, open *Settings → This PC*, choose *Pair a device*, and copy the link. It works once, within 5 minutes. With Tailscale HTTPS on, the link uses the `https://` address.
2. On the laptop, open the PC menu at the bottom of the sidebar, choose *Manage PCs…*, and paste it under *Add a PC*.

The app opens straight into a PC, with no picker: the last saved PC you opened, else the newest one you paired, else *This PC*. The PC menu at the bottom of the sidebar switches between *This PC* and your saved PCs in one click, and sets each PC's icon. *Manage PCs…* there, or `Ctrl/Cmd+Shift+O` (*Switch PC…*), goes back to the list. On Windows and Linux the app has no menu bar. On macOS the system menu bar only shows the *Fabs Bot* app menu. PC windows have no system title bar: the minimize, maximize and close buttons sit at the top right on Windows and Linux, the traffic lights sit at the top of the sidebar on macOS, and the sidebar's top row and the chat header move the window. A PC running an older Fabs Bot opens with the normal window frame. On Linux, opening the app starts *This PC*'s server if it isn't running yet; if it can't start, the app says so and you can still open your other PCs. Its data (saved PCs, sign-ins) lives in its own `Fabs Bot` app-data folder.

### An always-on PC, with no screen

On Linux, a PC that stays on can run Fabs Bot without a window, and your other PCs and phone use its bots. Put Fabs Bot on that PC, sign in to Claude Code or Codex there once, then run these in a terminal, also over SSH. `fabs-bot` stands for what you downloaded: the AppImage file, or `fabs-bot` in the unpacked folder.

| To | Run |
|---|---|
| Turn it on | `fabs-bot --start-at-boot on` |
| Pair another PC or a phone | `fabs-bot --pair` |
| See the log | `journalctl --user -u fabs-bot -f` |
| Turn it off | `fabs-bot --start-at-boot off` |
| Run it only until you press `Ctrl+C` | `fabs-bot --headless` |

Turning it on starts Fabs Bot right away and again each time the PC starts, even when nobody logs in. It keeps running after you log out and comes back after a crash. It needs systemd, which most Linux PCs have. It doesn't need `sudo`, unless this PC only lets an administrator allow programs to run while nobody is logged in. Then it prints the one command to run first.

- **Pairing.** `--pair` prints a QR code for a phone and a link for a PC. On the other PC, open Fabs Bot, choose *Manage PCs…*, and paste the link under *Add a PC*. Both need Tailscale. If the other PC can't connect, this PC's firewall may be blocking Fabs Bot: allow port 4800 for Tailscale.
- **Updating.** Download the new version, then run it with `--start-at-boot on`. Your bots, chats and paired devices stay. Keep the old file until the new version runs: if it can't start, Fabs Bot goes back to the old one and says so. Turn it on again after moving the file too, since Fabs Bot starts from where the file was when you turned it on.
- **The app on the same PC.** It uses the always-on Fabs Bot, and quitting the app leaves that running. If the app was open first, the always-on one takes over when you quit the app. `--headless` doesn't wait: if Fabs Bot is already running on this PC, it says so and exits.
- **Settings.** `--start-at-boot on` remembers `FABS_PORT`, `FABS_HOST`, `FABS_DATA_DIR` and `FABS_WORK_ROOT` from the table below. Put them in front of the command each time you run it, for example `FABS_PORT=4900 fabs-bot --start-at-boot on`. `--pair` needs the same `FABS_PORT`.

| env | default | |
|---|---|---|
| `FABS_PORT` | `4800` | |
| `FABS_DATA_DIR` | `~/.fabs-bot` | database, shared files, paired devices (`devices.json`, which keeps only a hash of each device's sign-in) |
| `FABS_WORK_ROOT` | `~/FabsBot` | bots' desk folders; `shared/` is visible to all of them and holds your uploads |
| `FABS_HOST` | – | bind to a single address instead of loopback + tailnet |
| `FABS_TAILSCALE_SERVE_PORT` | `8443` | HTTPS port for Tailscale HTTPS (never 443) |

## Building

For contributors, with [Bun](https://bun.sh) installed:

```sh
bun install
bun run start          # builds the web app, then serves on :4800
bun run dev            # server + Vite with hot reload: open http://127.0.0.1:5173 on this PC
bun run desktop        # builds, then opens the Electron app on a server that's already running
bun run package:linux  # on Linux: the x64 AppImage and tar.gz in dist/release
bun run package:mac    # on a Mac: the Apple silicon DMG in dist/release
```

The Vite dev server is loopback-only; use `bun run start` to reach the app from other devices.

Only one server can use a data folder at a time. A second one says so, changes nothing and exits with code 75, so set `FABS_DATA_DIR`, `FABS_WORK_ROOT` and `FABS_PORT` to run a development server next to the app.

`package:linux` needs no earlier build. electron-builder downloads Electron and a static AppImage runtime, and `scripts/linux-after-pack.mjs` adds the Bun that ran the build, the server and its production packages. Inside, `fabs-bot` opens the app, and the app starts the server if this PC doesn't have one running yet. The server stops with the app, even if the app crashes, and logs to `~/.local/state/fabs-bot/server.log`. The app starts it with `fabs-bot --headless`, which runs only the server, in the foreground and without a display.

The macOS app icon is `assets/icon.icns`. It is made from `assets/icon.svg` with `bun scripts/mac-icon.ts`; run that again after changing the SVG. The Linux package renders its icons from the same files.

## Lint

Run `bun run lint` before pushing. CI runs the same command alongside the compiler checks.

Oxlint checks application and test TypeScript in `server`, `shared`, `web/src`, and `desktop` with two rules: `typescript/no-explicit-any` and `typescript/no-unsafe-assignment`. Prefer `unknown` for external input and narrow it before use. Type-aware linting uses `oxlint-tsgolint`, which supports the project's TypeScript 7.

Existing violations are counted by file and rule in `lint-baseline.json` so adopting lint does not require a production-code cleanup. New files have no allowance. Increases fail; when you fix existing violations, reduce the matching baseline count. Do not increase counts to accept new violations. A count baseline cannot distinguish replacing one violation with another in the same file and rule, so review changed code too.

Lint supplements TypeScript; it does not replace CI typechecking. To inspect all existing findings directly, run `bunx --bun --no-install oxlint server shared web/src desktop`.

## Versions

Fabs Bot is in alpha. Versions follow semver with an `alpha` pre-release, starting at `0.1.0-alpha.1`, and every release is a `v<version>` git tag. `package.json` holds the version. The server prints it on start, and *This PC* shows the version that PC is running.

The iPhone app's version goes with it, but Apple only takes plain numbers. So `mobile/app.json` has the same first part as `version` and the alpha number as `ios.buildNumber`: `0.1.0-alpha.17` is 0.1.0 (17) on the iPhone. An app update without a new PC release gets 17.1, then 17.2.

To release, start from an up-to-date `main` with a clean tree. Set `ios.buildNumber` to the new alpha number and commit that first, because the version command stops when there are uncommitted changes:

```sh
git commit mobile/app.json -m "chore(mobile): set build number to 2"
bun pm version prerelease --preid alpha -m "chore(release): v%s"   # 0.1.0-alpha.1 → 0.1.0-alpha.2, commits, tags v0.1.0-alpha.2
git push origin main --follow-tags
```

## How it works

```
phone / laptop ──tailnet──▶ Bun server ──spawns per turn──▶ claude -p / codex exec / Cursor SDK / opencode / agy acp
                              │  ▲                                        │
                              │  └──── fabsbot MCP (loopback, per turn) ◀─┘
                              ▼
                           SQLite: bots, threads, messages, routines, connectors
```

- **Bots** pair a persona (name, role, instructions, look) with a CLI, model, desk folder, autonomy level, and connectors.
- **Turns.** Each message runs the bot's CLI headlessly in its desk folder. The CLI's own session is resumed, so a bot only gets new messages after its first turn. Output streams live into the thread: text, a compact work log of tool calls, and files.
- **The `fabsbot` MCP server** is injected into every Claude, Codex, Cursor and Antigravity turn. It gives each bot these tools:
  - `message_bot`: a private bot↔bot backchannel. You can read it; the chat shows the exchange as a card that opens it.
  - `ask_user`: tap-to-answer question cards, with one question or up to five in steps.
  - `request_secret`: a Secrets card where you paste an API key. It's kept in a `0600` file on this PC and set in the bot's environment, never in chat or prompts.
  - `share_file`
  - `set_status`: the live status line on the bot's sidebar row.
  - `set_topic`
  - `notify_user`
  - `schedule_routine`, `list_routines`, `delete_routine`
- **Group threads.** @mention bots in the composer, or use *Bring in a bot* in the panel that opens from the chat's name, to pull them in. Bots hand each other the floor with @Name, with a limit on hops.
- **Autonomy.**
  - *Just do it*: Claude runs in bypass mode; Codex runs without approvals or sandbox; Cursor and Antigravity skip their permission prompts.
  - *Ask me before acting*: Claude's and Antigravity's permission prompts become Allow/Deny cards on your phone (`--permission-prompt-tool` for Claude, ACP permission requests for Antigravity), while reads and the team tools stay free. Two team tools do ask: sending to a group's webhook, and starting a program on the bot's computer. What the bot then clicks and types in that program doesn't ask. For Antigravity, Fabs Bot adds a `PreToolUse` hook for each turn that makes `write_file` and `edit_file` ask too. agy lets a change through without asking when that hook fails, for example when it errors or times out. Cursor asks before commands, deletes and plugin tools. It can't ask before its own file edits or sub-agents, so those two tools are left out and it changes files through commands, which do ask. Codex runs sandboxed to its workspace.
- **Plugins (connectors).**
  - Claude and Codex bots inherit the MCP servers already set up in their own CLI: Claude Code's servers and claude.ai connectors (Notion, Google Drive, …), and the servers in Codex's `~/.codex/config.toml`. *Settings → Plugins* lists both, and *Rescan* reads them again.
  - Connectors you add in Fabs Bot (Notion, Google Drive, GitHub, Browser, or any custom MCP server) are attached per bot and passed to each run.
- **Routines.** Cron schedules run a bot on a prompt in its own thread. Bots can also schedule routines themselves.
- **A computer of its own (Linux).** A bot can start desktop programs on a hidden 1280×800 desktop that you watch and take over from its desk. Fabs Bot uses the first one this PC has: KDE's KWin (`kwin_wayland` and `busctl`), else Xfce (`xfwm4`, `weston` and `Xwayland`). Both also need `dbus-run-session` and `setsid`. With neither, bots don't get the computer tools. It never uses your real screen or your own desktop settings.

### Your configs are left alone

Fabs Bot never writes to `~/.claude.json`, `~/.codex/config.toml`, or Cursor, OpenCode or Antigravity configs. The one Tailscale setting it changes is its own HTTPS port, and only after you turn on Tailscale HTTPS. Everything is passed per run as flags: `--mcp-config` (inline JSON), `--append-system-prompt`, `--disallowedTools`, `codex -c key=value`, the MCP servers and instructions Antigravity gets when its session starts, and similar. Antigravity's hook is a small file in a new folder inside Fabs Bot's data folder for each turn, passed with `--add-dir` and removed when the turn ends. Folders a crash leaves behind are removed when Fabs Bot starts again.

## Provider support

| CLI | streaming | resume | team tools (MCP) | approvals |
|---|---|---|---|---|
| Claude Code | ✓ token stream | ✓ | ✓ | ✓ relayed to your phone |
| Codex | ✓ per item | ✓ | ✓ | sandbox instead |
| Cursor | ✓ token stream | ✓ | ✓ | ✓ relayed to your phone |
| OpenCode | ✓ | ✓ | – | skip-permissions or nothing |
| Antigravity CLI (`agy`) | ✓ | ✓ | ✓ | ✓ relayed to your phone |

Cursor runs through its own SDK, which ships with Fabs Bot, so there's no CLI to install. Sign in under *Settings → Providers → Cursor* with the account that has your Cursor or Grok subscription. The models come from that plan, and each bot has to pick one. The sign-in is a key kept in a `0600` file in Fabs Bot's data folder and lasts 90 days. *Sign out* deletes it from this PC; to cancel the key itself, remove "Fabs Bot" from the API keys in Cursor's dashboard. Cursor bots keep their sessions in the same data folder and read the project rules in their desk, not your own Cursor settings. Those sessions also hold the addresses, headers and keys of the bot's plugins. They stay there after you remove a plugin, in a folder only your user can open, so revoke a plugin's key at the service if it must stop working.

Antigravity runs through `agy acp`. Sign in once with `agy login` in a terminal; Fabs Bot says when it's needed. Its models come from `agy models`, and each bot has to pick one. Bots saved on the old Gemini CLI move to Antigravity with their chats and ask for a model.

agy saves the plugins it's given in its own chat history under `~/.gemini/antigravity-cli/conversations`, with their addresses, headers and keys, and keeps them there after you remove the plugin from Fabs Bot. Fabs Bot doesn't edit or delete agy's files, so revoke a plugin's key at the service if it must stop working.

## Verify

`.claude/skills/verify-fabs-bot/` is a project skill that lets agents (Claude Code, and Cursor via the `.cursor/skills` symlink) prove the app works the way a user experiences it. It launches an isolated instance with its own port and data, drives it through headless Chromium plus real bot turns, keeps evidence in `.verify/artifacts/` (gitignored), and cleans up after itself.

```sh
C=.claude/skills/verify-fabs-bot/scripts/control-fabs
$C launch && $C doctor && $C seed && $C browser start && $C browser open /
# …drive a recipe from .claude/skills/verify-fabs-bot/features/…
$C privacy-check && $C cleanup
```

## License

Fabs Bot is available under the [MIT License](LICENSE), provided "as is" without warranty. You can use, modify, and redistribute it, including commercially, while keeping the copyright and license notice.

Third-party code and assets retain their own licenses and notices, including the [provider icons](web/src/components/ProviderIcon.LICENSE) and [plugin logos](web/src/assets/plugins/LICENSE). The Linux app also includes Cursor's SDK (`@cursor/sdk`), which isn't open source: all rights reserved by Anysphere, under [Cursor's Terms of Service](https://cursor.com/terms-of-service).

## Layout

```
server/            Bun HTTP + WebSocket server
  orchestrator.ts  turn queue, prompts, @mention routing, bot↔bot backchannels
  mcp.ts           the fabsbot MCP server bots call back into
  providers/       one adapter per CLI → normalized events
  scheduler.ts     routines (croner)
  tailscale.ts     Tailscale status, plus Tailscale HTTPS on its own serve port
  auth.ts          pairing codes, device sign-ins + loopback trust
shared/            types + bot templates + connector presets
web/               React app: Tailwind + shadcn (sidebar, chat, desk panel, new bot, dialogs, desktop launcher)
desktop/           Electron app: PC launcher, one window per connection
  linux/           Linux package: the command it runs, and how the app starts its server
```
