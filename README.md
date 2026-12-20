<img src="web/public/icon.svg" width="64" height="64" alt="">

# Fabs Bot

A team of always-on agents that live on your PC and use it as their workplace. They run on the agent CLIs you already have (Claude Code, Codex, and others), and you reach them from your phone or laptop over Tailscale.

It's laid out like Grok Bot: a sidebar of bots, a chat with the one you picked, and a desk panel with its files and routines. Each bot has a role, a desk folder, plugins, and routines. You can watch them work, see them message each other, and step in when one needs you.

## Run it

```sh
bun install
bun run start        # builds the web app, then serves on :4800
```

The server listens on `127.0.0.1` and on this PC's Tailscale IP. It never listens on your LAN. To pair a phone or laptop, open the app on the PC, tap *This PC*, choose *Pair a device*, and scan the QR code with your phone (the phone must be on your tailnet). On a PC with no screen, run `bun run pair` there instead (see [Always-on headless PC](#always-on-headless-pc)). Each pairing link works once and expires after 5 minutes. Every paired device gets its own sign-in and shows up under *Paired devices*, where *Remove* signs out just that device.

### Tailscale HTTPS

Optional, and off until you turn it on: *This PC → Tailscale HTTPS*. It serves the app at `https://<pc>.<tailnet>.ts.net:8443`, which turns on the mic and lets you install the app to your home screen. Every device still pairs once: scan the QR code or open the pairing link, which uses the `https://` address while this is on. An app installed to the home screen may need to pair again on its own. Fabs Bot never treats Tailscale's login header as proof of who you are.

Under the hood it runs `tailscale serve --bg --https=8443 http://127.0.0.1:4801`, and turning it off runs `tailscale serve --https=8443 off`. That HTTPS port is the only serve setting Fabs Bot ever touches:

- It never uses 443, so other apps' Tailscale HTTPS (for example one already on `:443`) keeps working.
- If another app already holds 8443, Fabs Bot refuses and changes nothing. Pick a free port with `FABS_TAILSCALE_SERVE_PORT`.
- Requests through HTTPS arrive on their own loopback port (`FABS_PORT + 1`). There they are never treated as coming from this PC, and the bots' MCP endpoint is refused.

### Always-on headless PC

Fabs Bot doesn't need a screen. Run it on a PC that stays on, such as a Fedora workstation, a home server or a mini PC, and reach it from your phone, laptop or the desktop app over Tailscale. Bots keep working and routines keep firing while your other devices sleep. Bot screens use headless Chromium. A bot's computer needs KDE's `kwin_wayland`, which runs its own virtual display.

On the always-on PC (Linux with systemd), once:

```sh
bun install
claude            # sign in to each agent CLI you'll use (codex login, …); SSH is fine
tailscale up      # the server listens on this PC's tailnet IP
bun run service install
bun run pair      # prints a QR code and a one-time pairing link
```

`bun run service install` writes a systemd user service (`~/.config/systemd/user/fabs-bot.service`), starts it, and turns on lingering, so it starts at boot and keeps running after you log out. If lingering needs admin rights it tells you the `sudo loginctl enable-linger` line to run. The service rebuilds the web app on every start and restarts the server if it crashes. It runs with the `PATH` and `FABS_*` settings of the shell you installed it from, so the agent CLIs are found. Anything that looks secret (`*_KEY`, `*_TOKEN`, …) is left out of the unit file: set those in *Settings → Providers*.

Pair each device with `bun run pair` on that PC. Scan the QR code with your phone (on your tailnet), or paste the link into the desktop app on your laptop: PC menu → *Manage PCs…* → *Add a PC*. `bun run --silent pair --link` prints only the link. Each link works once and expires after 5 minutes, just like the one in *This PC*. After the first device is paired, you can pair the rest from that device's *Settings → This PC*.

| command | |
|---|---|
| `bun run service status` | is it running |
| `bun run service logs` | follow the server log |
| `bun run service restart` | after `git pull`: rebuilds the web app and restarts |
| `bun run service uninstall` | stops and removes the service. Bots, chats and desks stay |

Usage telemetry and thread event logs (`/api/usage`, `/api/threads/:id/events`) answer only on the PC itself, so on a headless PC read them with `curl` over SSH.

### Desktop app

```sh
bun run desktop      # builds, then opens the Electron app
bun run package:mac    # on a Mac: builds the Apple silicon DMG into dist/release
bun run package:linux  # on Linux: builds an x64 AppImage and a tar.gz into dist/release
```

On Linux, unpack the tar.gz and run `fabs-bot` inside it. Nothing else needs installing. The AppImage also works: `chmod +x` it and run it. It needs FUSE 2 (`sudo dnf install fuse-libs` on Fedora), or run it with `--appimage-extract-and-run`.

The macOS app icon is `assets/icon.icns`. It is made from `assets/icon.svg` with `bun scripts/mac-icon.ts`; run that again after changing the SVG.

The desktop app is a window onto a Fabs Bot server: this PC's, or another PC's on your tailnet. Run it on your laptop to work with the bots on your PC:

1. On the PC, open *Settings → This PC*, choose *Pair a device*, and copy the link. It works once, within 5 minutes. With Tailscale HTTPS on, the link uses the `https://` address.
2. On the laptop, open the PC menu at the bottom of the sidebar, choose *Manage PCs…*, and paste it under *Add a PC*.

The app opens straight into a PC, with no picker: the last saved PC you opened, else the newest one you paired, else *This PC*. The PC menu at the bottom of the sidebar switches between *This PC* and your saved PCs in one click, and sets each PC's icon. *Manage PCs…* there, or `Ctrl/Cmd+Shift+O` (*Switch PC…*), goes back to the list. On Windows and Linux the app has no menu bar. On macOS the system menu bar only shows the *Fabs Bot* app menu. PC windows have no system title bar: the minimize, maximize and close buttons sit at the top right on Windows and Linux, the traffic lights sit at the top of the sidebar on macOS, and the sidebar's top row and the chat header move the window. A PC running an older Fabs Bot opens with the normal window frame. For *This PC* it attaches to a server that's already running (`bun run start` or `bun run service install`); it doesn't start one yet. Its data (saved PCs, sign-ins) lives in its own `Fabs Bot` app-data folder.

To develop with hot reload: `bun run dev` (server + Vite together), then open `http://127.0.0.1:5173` on this PC. The Vite dev server is loopback-only; use `bun run start` to reach the app from other devices.

| env | default | |
|---|---|---|
| `FABS_PORT` | `4800` | |
| `FABS_DATA_DIR` | `~/.fabs-bot` | database, shared files, paired devices (`devices.json`, which keeps only a hash of each device's sign-in) |
| `FABS_WORK_ROOT` | `~/FabsBot` | bots' desk folders; `shared/` is visible to all of them and holds your uploads |
| `FABS_HOST` | – | bind to a single address instead of loopback + tailnet |
| `FABS_TAILSCALE_SERVE_PORT` | `8443` | HTTPS port for Tailscale HTTPS (never 443) |

## Versions

Fabs Bot is in alpha. Versions follow semver with an `alpha` pre-release, starting at `0.1.0-alpha.1`, and every release is a `v<version>` git tag. `package.json` holds the version. The server prints it on start, and *This PC* shows the version that PC is running.

To release, start from an up-to-date `main` with a clean tree:

```sh
bun pm version prerelease --preid alpha -m "chore(release): v%s"   # 0.1.0-alpha.1 → 0.1.0-alpha.2, commits, tags v0.1.0-alpha.2
git push origin main --follow-tags
```

## How it works

```
phone / laptop ──tailnet──▶ Bun server ──spawns per turn──▶ claude -p / codex exec / cursor-agent / opencode / gemini
                              │  ▲                                        │
                              │  └──── fabsbot MCP (loopback, per turn) ◀─┘
                              ▼
                           SQLite: bots, threads, messages, routines, connectors
```

- **Bots** pair a persona (name, role, instructions, look) with a CLI, model, desk folder, autonomy level, and connectors.
- **Turns.** Each message runs the bot's CLI headlessly in its desk folder. The CLI's own session is resumed, so a bot only gets new messages after its first turn. Output streams live into the thread: text, a compact work log of tool calls, and files.
- **The `fabsbot` MCP server** is injected into every Claude and Codex turn. It gives each bot these tools:
  - `message_bot`: a private bot↔bot backchannel. You can read it; the chat shows the exchange as a card that opens it.
  - `ask_user`: tap-to-answer question cards.
  - `request_secret`: a Secrets card where you paste an API key. It's kept in a `0600` file on this PC and set in the bot's environment, never in chat or prompts.
  - `share_file`
  - `set_status`: the live status line on the bot's sidebar row.
  - `set_topic`
  - `notify_user`
  - `schedule_routine`, `list_routines`, `delete_routine`
- **Group threads.** @mention bots in the composer, or use *More → Bring in a bot*, to pull them in. Bots hand each other the floor with @Name, with a limit on hops.
- **Autonomy.**
  - *Just do it*: Claude runs in bypass mode; Codex runs without approvals or sandbox.
  - *Ask me before acting*: Claude's permission prompts become Allow/Deny cards on your phone (`--permission-prompt-tool`), while reads stay free. Codex runs sandboxed to its workspace.
- **Plugins (connectors).**
  - Claude and Codex bots inherit the MCP servers already set up in their own CLI: Claude Code's servers and claude.ai connectors (Notion, Google Drive, …), and the servers in Codex's `~/.codex/config.toml`. *Settings → Plugins* lists both, and *Rescan* reads them again.
  - Connectors you add in Fabs Bot (Notion, Google Drive, GitHub, Browser, or any custom MCP server) are attached per bot and passed to each run.
- **Routines.** Cron schedules run a bot on a prompt in its own thread. Bots can also schedule routines themselves.

### Your configs are left alone

Fabs Bot never writes to `~/.claude.json`, `~/.codex/config.toml`, or Cursor or OpenCode configs. The one Tailscale setting it changes is its own HTTPS port, and only after you turn on Tailscale HTTPS. Everything is passed per run as flags: `--mcp-config` (inline JSON), `--append-system-prompt`, `--disallowedTools`, `codex -c key=value`, and similar.

## Provider support

| CLI | streaming | resume | team tools (MCP) | approvals |
|---|---|---|---|---|
| Claude Code | ✓ token stream | ✓ | ✓ | ✓ relayed to your phone |
| Codex | ✓ per item | ✓ | ✓ | sandbox instead |
| Cursor Agent | ✓ | ✓ | – | `--force` or nothing |
| OpenCode | ✓ | ✓ | – | skip-permissions or nothing |
| Gemini CLI | plain text | – | – | `-y` or nothing |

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

Third-party code and assets retain their own licenses and notices, including the [provider icons](web/src/components/ProviderIcon.LICENSE) and [plugin logos](web/src/assets/plugins/LICENSE).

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
```
