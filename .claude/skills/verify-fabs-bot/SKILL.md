---
name: verify-fabs-bot
description: Launch an isolated Fabs Bot instance and prove its behavior the way a user sees it — the bot sidebar, chats, the desk panel, file sharing, bot↔bot messaging, question/approval cards, and Tailscale pairing — with a headless browser plus real agent CLI turns. Use whenever you change Fabs Bot (server, providers, MCP tools, or web UI) and need evidence it works, or when asked to "verify", "smoke test", or "prove" a Fabs Bot feature.
---

# Verify Fabs Bot

Fabs Bot is a Bun server (`server/`) and a React web app (`web/`). Bots are real agent CLI processes (`claude -p`, `codex exec`, …) that the server spawns per turn. Each turn gets a per-turn `fabsbot` MCP server, so a bot can message other bots, ask the user questions, and share files. Users reach the app in a browser on the PC, or from a phone over Tailscale.

You verify it with `control-fabs`, the harness in this folder. It starts a **private** instance with its own port, database, and bot desks, drives it through headless Chromium, and collects evidence that survives teardown. **Never drive the user's own instance** (default port 4800, `~/.fabs-bot`, `~/FabsBot`). It holds their real bots and threads.

```sh
C=.claude/skills/verify-fabs-bot/scripts/control-fabs   # run from the repo root
$C help
```

Requirements: `bun`, `node`, and a Chromium. The harness picks the newest browser under `~/.cache/ms-playwright/chromium-*`, or system Chrome/Chromium; override with `FABS_VERIFY_CHROME`. `playwright-core` comes from the repo's devDependencies (`bun install`). Real bot turns need a logged-in `claude` CLI; `codex` and `agy` (Antigravity) are optional. Cursor bots need a sign-in; see [Cursor bots](features/cursor.md).

## Launch

```sh
$C launch                # builds web, starts on the first free port ≥ 4870, loopback only
$C launch --tailnet      # also binds this PC's Tailscale IP (pairing and the desktop app's remote PC)
$C launch --tailnet --tailscale-shim   # plus a simulated `tailscale serve` (Tailscale HTTPS)
$C launch --link-sites   # plus made-up `.test` websites for link previews
```

`--tailscale-shim` puts a stand-in `tailscale` first on the instance's PATH. `status` goes to the real CLI (read-only). `serve` changes go to a copy of the user's serve config kept in the run dir, and anything else fails. Never turn on Tailscale HTTPS without it: that would change the user's real Tailscale.

It's ready when the command prints `ready  run=<id>  url=http://127.0.0.1:<port>`; it has already polled `/api/host` until it answered. Run state lives in `$XDG_RUNTIME_DIR/fabs-verify/<run>/` (data dir, bot desks, `server.log`, browser profile). Evidence goes to `.verify/artifacts/<run>/` in the repo, which is gitignored. Only one instance per run; `launch` refuses if the current run is still up. Use `--run <id>` to address a specific run.

The server runs from source and the web app from `dist/web`. After you edit `server/`, `shared/`, or `web/`, run `cleanup` and `launch` again. `doctor` warns when either is stale.

Teardown is `$C cleanup` (see Cleanup).

## Doctor

```sh
$C doctor
```

Read-only. Exit code 1 on any `FAIL`. It checks:
- the server pid is alive and is `server/index.ts`;
- the port is owned by that pid;
- `/api/host` answers, and its work root is this run's scratch dir (proof you are on the isolated instance, not the user's);
- the web build is newer than its sources, and the server source hasn't changed since launch;
- which agent CLIs are installed;
- the browser's CDP port answers.

A stale web build or changed server source is only a `warn`, so `doctor` still exits 0. Read the lines: exit 0 doesn't prove the instance runs your latest code.

Run it first, after any surprising result, and after any failed drive. If it fails, `cleanup` and `launch` again rather than driving a sick instance.

## Drive

Setup goes through the API; behavior goes through the UI. Seed fixtures once:

```sh
$C seed      # Chief, Design (Claude Haiku 5.5), Careful (Claude Haiku 5.5, "ask" autonomy), Engineer (Codex, if installed)
             # alongside the starter bot every fresh install gets: Chief of Staff
```

Then drive the browser. Every command connects, acts, and disconnects; the page, cookies, and viewport persist between commands. At 430x932 each command re-applies the viewport, which fires a window resize and closes any open select list, so capture open lists at 1440x900.

```sh
$C browser start [--viewport 1440x900]      # 430x932 for the phone layout; restart to switch
$C browser open /
$C browser click --role button --name "Bot Chief"
$C browser wait  --role region --name "Thread with Chief"
$C browser fill  --label "Message" --value "…"
$C browser press --label "Message" --key Enter
$C browser eval  "document.querySelector('[role=region][data-thread-id]').dataset.threadId"
$C wait <threadId> --for file|html|question|approval|screen|connector|secret|idle|blocked|text:<substring> [--timeout 180]
$C thread <threadId>                        # compact dump: authors, tool steps, files, cards
```

`--for idle` passes once every bot reply to the latest user or routine message (in a backchannel, the latest bot-to-bot request) has finished and the thread hasn't changed for 2.5 s. It exits 1 instead when any of those replies ended in an error (in a group, one failed bot is enough) or a question, approval, screen hand-over or secret card is left waiting on you. An open approval counts even while its reply is still streaming, because the bot can't go on until you decide; an open question counts once its reply has finished. `--for blocked` passes when a question, approval, screen hand-over or secret card is waiting on you, and exits 1 on an error or a plain finish. A timeout exits 2.

Targets are ARIA roles and names that the app sets on purpose. Prefer them over CSS:

| UI | handle |
|---|---|
| sidebar | `--role complementary --name "Bots"`; bot rows `--role button --name "Bot <Name>"` (preview line shows live status); group rows `"Thread: <title>"`; row dots `--role img --name "Needs you"` / `"Unread"`; top row holds `"Search"` (opens the palette) and `"New bot"` (`+`); pinned chats sit above the list as tiles in `--role group --name "Pinned"` with the same `"Bot <Name>"` / `"Thread: <title>"` names, the team lead first in a nested `--role group --name "Team lead"` (none of them repeated as rows); footer holds the PC menu, `"Limits"` (opens the limits dialog) and `"Settings"` (opens the settings dialog); apps are connected from Settings → Plugins → Apps |
| window buttons | desktop app on Windows/Linux only: one `--role group --name "Window controls"` with `Minimize` / `Maximize` or `Restore` / `Close`, always at the top right corner of the window, whatever is open |
| sidebar toggle | desktop only, `id="sidebar-toggle"`, top left of the main pane header (open thread, `New bot`, a full-pane bot screen, or the empty `Pick a bot` view; never in a side chat): `"Collapse sidebar"` while the sidebar is open, `"Expand sidebar"` on the rail, with `aria-expanded`; exactly one in the DOM; focus stays on it after toggling; hidden under 768px |
| sidebar rail | desktop only, after `"Collapse sidebar"`: the same `--role complementary --name "Bots"`, 72px wide, with the `--role group --name "Pinned"` (the team lead first, in `--role group --name "Team lead"`), `--role navigation --name "Chats"` holding the rest as the same `"Bot <Name>"` / `"Thread: <title>"` buttons as icons (dots and `aria-current` kept), then `"New bot"`, `"Search"`, `"Plugins"` (opens Settings → Plugins), `"Limits"`, the PC menu (icon only) and `"Settings"`; hovering or focusing an icon shows `--role tooltip` (`"<Name> <latest preview>"` or `"<Name> No messages yet"`); saved in `localStorage.sidebarCollapsed`; phones always get the full list. See [Sidebar rail](features/sidebar-rail.md) |
| search palette | `browser press --key Control+k` or `--role button --name "Search" --exact`: `--role dialog --name "Search"` with `--role combobox --name "Search"` and `--role listbox --name "Results"` holding `--role group` `Chats` / `Actions` / `Settings`; each result is `--role option --name "<name>"`, and the first nine chats and actions end in `Ctrl+1` to `Ctrl+9`. See [Search palette](features/command-palette.md) |
| shortcuts sheet | `browser press --key Control+/` or `Keyboard shortcuts` in the palette: `--role dialog --name "Keyboard shortcuts"` with `--role region` `Anywhere` / `In Search` / `Writing a message` / `Menus and dialogs` |
| settings dialog | nav `--role navigation --name "Settings sections"` with `--label "Search settings"` and buttons `Providers` / `Plugins` / `This PC` / `Appearance` (the open one has `aria-current="page"`); breadcrumb `--role navigation --name "breadcrumb"` (`Settings / <Section>`); `"Close settings"`, Escape, or the overlay dismisses it; `"Back"` returns to the section list on phone; the section is `--role region --name "<Section>"`. Desktop opens on Providers; at 430px it opens the section list |
| limits dialog | header with `"Refresh"`, `"Close limits"` and a `--role status` note (`Checking…` / `Checked …`); one scrolling page with `--role region --name "Claude Code"`, then `"Codex"`, then `"Antigravity CLI"`; one `--role group --name "<Window>"` per usage window holding the pace `--role img` (`Ahead of pace…` / `On pace…` / `Under pace…`), the bar `--role img --name "<n>% left, <m>% of the window left"`, and the countdown (`Resets in …`); Escape or the overlay dismisses it. Full screen at 430px |
| Appearance section | `--role region --name "Appearance"` with `--role combobox --name "Theme"` (`System` / `Light` / `Dark`, options `--role option`) and `--role radiogroup --name "Accent color"` (`--role radio` `Neutral` / `Bot color`; Bot color paints your bubbles and `Send` in 1:1 chats) and `--role switch --name "Show link previews"` (off by default, one setting for the PC); `<html>` carries the `dark` class while dark is showing |
| PC menu | trigger `--role button --name "PC <name>"` (`This PC` or a saved PC's name in the desktop app, else the PC's hostname); menu `--role menu --name "PC <name>"` with the status (`All quiet` / `<n> bots working` / `Reconnecting…`) and one `--role menuitemradio` per PC, the open one `[checked]`; desktop app only: `"Change icon"` (`menuitemradio` `Monitor` / `Laptop` / `Tower` / `Server` / `Home` / `Work`) and `"Manage PCs…"` |
| chat menu | right-click, long-press, or `browser press … --key Shift+F10` on any sidebar row, tile or rail icon: `--role menu --name "Chat menu"` with `--role menuitem` `Pin` / `Unpin` (not on the team lead), `Mark as unread` / `Mark as read` and `Copy conversation ID` (both only once the bot has a chat), `Delete`; `Delete` opens `--role dialog --name "Delete “<name>”?"` with `Cancel` / `Delete`. See [Sidebar pins](features/sidebar-pins.md) |
| new bot pane | `--role region --name "New bot"`; `--role radio` in groups `Shape` (`blob`, `heart`, …) / `Color` (`Orange`, `Teal`, … and `Black or white`); `--label "Name"`; suggestions `"Suggestion <Template>"`; `"Get started"` |
| open thread | `--role region --name "Thread with <title>"`; conversation `--role log --name "Conversation"`, with `--role separator --name "Unread"` above the first message you haven't seen, where user and bot messages carry `data-author` (system lines don't) and time lines are `--selector "[role=log] > div > time"` (`Today 11:17 AM` / `Yesterday 7:39 AM` / `Sat, Dec 26 10:50 PM`, plus the year if it isn't this one); composer `--label "Message"` (a rich-text `role=textbox`: read its text with `.textContent`, not `.value`), `"Send"` (`"Environment disconnected"` while offline), `"Stop"`, `"Attach"`; offline banner `--role alert` with `"Reconnect"`; for a bot on a provider that needs a model (Antigravity, Cursor) and has none, `--role alert` `Pick a model for <Name>` with `"Pick model"`, which opens its editor |
| mentions | `@` in the composer opens `--role listbox --name "Mention a bot"` with `--role option --name "<Name>"` (ArrowUp/ArrowDown move, Enter or Tab picks, Escape closes); a picked bot is a chip, `[role=textbox][aria-label=Message] [data-mention]`; in sent messages each mention is `--role button --name "@<Name>" --exact`, which opens that bot's 1:1 |
| message actions | hovering a user or bot message (`$C browser hover --selector "[data-author]" --nth <n>`), or moving keyboard focus into it, shows `--role group --name "Message actions"` with `"More"`; hover the message first, until then it only has a visually hidden `"More"` button for Tab. The time sent is `More`'s `--role tooltip`. `More` opens `--role menu --name "More"` with `--role menuitem` `Copy` (only with text), `Copy message ID`, and `Read aloud` / `Stop reading` (only if the browser has an on-device voice). On touch, a long press on the bubble opens the same menu. None on time lines, system lines, exchange and routine lines, or a streaming reply. See [Message actions](features/message-actions.md) |
| thread header | `"Back"` (phone, or desktop inside a backchannel), the centered pill (avatar, title, topic) which is the `"Open desk"` button (`id="open-desk"`, `aria-pressed` while the desk is open; a plain label in side chats). Hovering it with a mouse, or keyboard focus, widens it and shows an arrow after the name (`#open-desk > svg.lucide-chevron-right`; not on touch, nor when only the avatar fits). The chat's own actions are in the drawer it opens |
| webhook dialog | `--role dialog --name "Outgoing webhook"` with a `--role status` line (`Not set up yet…` / `Set up…`), `--label "Endpoint URL"`, `--role switch --name "Sign requests"`, then `--label "Signing secret"`, `--label "Signature header"`, `--role combobox --name "Encoding"` (`Hex` / `Base64`), `--label "Prefix (optional)"`; `Remove` (once set up) / `Cancel` / `Save`; errors `--role alert` |
| link preview | with `Show link previews` on, hover or focus a link in a bot's message to open its card `--role link --name "Preview: <page title>"`; see [Link previews](features/link-previews.md) |
| cards | `--role group --name "Question: <q>"` (options are buttons named `"<Letter> <option>"`; multi-select cards add the text `Choose all that apply`, `[pressed]` options and `"Done"`; once answered the card holds `--role list --name "Your answer"` with one `listitem` per pick); several questions asked together are one such group, named after the question showing, with `--role img --name "Question <n> of <m>"` (the dots), `[pressed]` options, `"Back"` (from the second one), `"Skip"` and `"Next"` (`"Done"` on the last), `"Close questions"` (the × that closes the whole set without telling the bot), and after sending `"Back"` / `"Next"` to look through the answers (`Skipped` for a skipped one); `--role group --name "Approval: <Tool>"` with buttons `Allow` / `Deny`; bot↔bot `--role button --name "Exchange with <Bot>"` (opens the backchannel); `--role group --name "Webhook setup"` with `"Set up webhook"`; `--role group --name "Webhook delivery"` (state text `Sending to the webhook` / `Received by the webhook` / `Not delivered to the webhook`); app connect `--role group --name "App: <App>"` with `"Connect <App>"` (or, once connected, `--role status` `Connected` / `Connected · <n> accounts` with `"Add account to <App>"`, which opens `--label "Account label"` + `"Connect"` and turns into `"Cancel"`, and `"Manage <App>"`, which opens that app's accounts page; `--role status` `Closed` and no buttons once its bot left the chat), opening `--role dialog --name "Connect to <App>"` with `Continue` and a `"Settings → Plugins"` link (opens Settings → Plugins, where servers added in Fabs Bot have a row menu with `Edit` / `Remove`, plus `Revoke access` once signed in); `--role group --name "Secret: <name>"` with `--label "<ENV_KEY>"` (a password field), `"Show value"` / `"Hide value"`, `Not now`, `Submit`, settling to the text `Saved securely · available as <ENV_KEY>` or `Not added: <name>` |
| usage limit | card `--role group --name "Usage limit"` with a `--role status` line (`Reached its usage limit Continues at <time>` / `Resets at <time>`) and `"Cancel"` or `"Continue"` (use `--exact`) until it ends; the switch is `--role switch --name "Continue after usage limits"` in the Providers region; `control-fabs wait <thread> --for limit` |
| bot screen | desk tile `--role region --name "<Bot>'s screen"` with `"Open <Bot>'s screen"` (disabled while nothing is open); pill dot `--role img --name "<Bot> is using its screen"` inside `"Open desk"`; tile caption `<Bot>'s screen · Asleep` / `Idle` / `Active`; expanded view `--role region --name "<Bot>'s screen"` with `"Back to desk"`, `--label "Address"`, a `--role status` chip (`<Bot> is using it` / `Idle` / `You` / `Handing back…` / `Nothing open`), `"Take control"` / `"Hand back to <Bot>"`, `"Close screen"`, the page `canvas` (click with `--at x,y`) and `--label "Type on <Bot>'s screen"` for typing; card `--role group --name "Screen: <reason>"` with `Take over` / `I'm done` / `Skip` |
| bot computer | while the computer is open, the desk's single tile is `--role region --name "<Bot>'s computer"` with `"Open <Bot>'s computer"` (reads `Starting…` while it boots), otherwise it's the screen tile; pill dot `--role img --name "<Bot> is using its computer"`; expanded view `--role region --name "<Bot>'s computer"` with `"Back to desk"`, a `--role status` chip, `"Take control"` / `"Hand back to <Bot>"`, `"Close computer"`, the desktop `canvas` (click with `--at x,y`) and `--label "Type on <Bot>'s computer"`; card `--role group --name "Computer: <reason>"` with `Take over` / `I'm done` / `Skip` |
| desk panel | `--role complementary --name "<Bot>'s desk"` with the bot's avatar and `--role heading --name "<Bot>"` on top; tabs `--role tablist --name "Desk sections"` with `--role tab` `Desk` / `Settings`; files `--role group --name "Desk files"`; routines `--role group --name "Routine <name>"` each with `"Run <name> now"` and `--role switch --name "Enable <name>"` (saves at once, `Paused` when off); the Desk tab ends with `--role region --name "This chat"` with `"Rename"` (names the chat, not the bot; opens `--role dialog --name "Rename thread"` with `--label "Thread name"` and `Cancel` / `Save`), `"Bring in a bot"` (1:1s only; opens `--role menu --name "Bring in a bot"` with a `--role menuitem` per bot) and `"Delete thread"`, which opens `--role dialog --name "Delete “<title>”?"` with `--role list --name "Bots in this thread"`, `Cancel` / `Delete`; a backchannel opens the first bot's desk with `"Show <Bot>"` for both, or, once both are retired, `--role complementary --name "Chat details"` with only `This chat`; Settings tab inputs `--label "Name" --exact`, `Label (optional)`, `Description` and `"Edit <Bot>"` (More settings); `"Close desk"` (returns focus to the pill) |
| group drawer | in a group, `"Open desk"` opens `--role complementary --name "Group details"` instead: the avatars, `--role heading --name "<title>"`, and `--role tablist --name "Group sections"` with `--role tab` `Details` / `Library` / `Members`; `"Close desk"` closes it, on a phone Escape too (an open page closes first). Details: `--label "Name" --exact` and `--label "Topic"` (saved on leaving the field), `--role group --name "Webhook"` (`Set up` / `Not set up`) with `"Set up outgoing webhook"` or `"Edit outgoing webhook"`, then `--role region --name "<Bot>'s desk"` with `"Show <Bot>"` per member (two or more), the same tile, files, routines and chats as a bot's desk, and `"Edit <Bot>"`, and last `"Delete thread"` (the same dialog as in a desk). Library: `--role list --name "Library"`, one button per item named `<file or title> <Bot> · <time>`. Members: `--role list --name "Members"` with `"Chat with <Bot>"` and `"Remove <Bot>"` (not on the last bot; seen on hover or focus, always on touch), the button and menu `"Add member"`; removing a bot that is working opens `--role dialog --name "Remove <Bot>?"` with `Cancel` / `Remove` |
| files | chip `--role button --name "File <name>"`; viewer `--role dialog --name "<name>"` |
| html visuals | frame container `--role group --name "Visual: <title>"` with `iframe[title="<title>"]` (`sandbox="allow-scripts"`) and `--role button --name "Open <title>"`, which opens the page viewer; unavailable fallback `--role status` (`This visual is no longer available.` / `This visual can't load while offline.` with `Retry`) |
| pages | card `--role group --name "Page: <page title>"` with a preview that takes no clicks or focus, `--role status --name "Loading <page title>"` until it has loaded, and `"Open <page title>"` over the whole card (fallbacks say `This page…`); viewer `--role region --name "<page title>" --exact` over the chat area (the chat under it is `inert`, so there is one `Message` composer) with `"Show new version"` (only when there is one), `"Chat"` (`aria-pressed`), link `"Download"` (a disabled button until the page is ready) and `"Close page"`; small chat `--role region --name "Chat with <chat>"` (the bot's or group's name, not the page's) with `"Recent messages"` (`aria-expanded`, opens `--role log --name "Recent messages"`) and the normal composer (`--label "Message" --exact`, otherwise `"Recent messages"` matches first); Escape and Back close the viewer |
| bot editor | dialog `"Edit <Name>"`; inputs by label: `Name`, `Role`, `How it works`, `Desk folder`; model picker `--role combobox --name "Model"` (options `--role option` in groups `Recent` / `Legacy`, plus `CLI default` and `Custom model…`, which shows `--label "Model ID"`; Antigravity and Cursor bots have no `CLI default`, and the picker reads `Pick a model` until one is picked); `--role radio` in groups `Shape` / `Color` / `Brain` / `Autonomy`; `--role switch --name "Team lead"`; once the bot has saved secrets, `--role group --name "Secret <ENV_KEY>"` per key with `"Remove <ENV_KEY>"` |
| Providers section | `--role region --name "Providers"`; list `--role group --name "Agent CLIs"` with a button per CLI (`"<Name> v<version> <status>"`) and `--role switch --name "Enable <Name>"`; details `--role region --name "<Name> settings"` with `--label "Display name"`, `"Binary path"`, `"Launch arguments"`; `--role group --name "Environment variables"` with `"Add variable"`, `--label "Variable <n> name"` / `"Variable <n> value"`, `"Remove <NAME>"`; `--role combobox --name "Default model"` (options `--role option` in groups `Recent` / `Legacy`, plus `CLI default` and `Custom model…`, which shows `--label "Default model ID"`; Antigravity and Cursor have no `CLI default`); Cursor has no binary path or launch arguments but an `Account` row with a `--role status` line (`Not signed in.` / `Finish signing in on the sign-in page…` / `Signed in…`) and `"Sign in"`, link `"Open sign-in page"` + `"Cancel"`, or `"Sign out"`; `"Refresh"` (reads `Checking…` while the background check runs) |
| Plugins apps | in `--role region --name "Plugins"`, `--role region --name "Apps"` comes first: `--role list --name "Apps"` with one `listitem` per built-in (Gmail, Google Drive, Google Calendar, Notion, GitHub, Browser), each holding a card `--role group --name "App <Name>"` that reads `"Connect <Name>"` (opens `Add <Name>`), `--role status` `Connected` (signed in, or a bot's check reported it ready), `Added` (saved but not confirmed), `Needs sign-in` / `Sign-in failed` with `"Sign in to <Name>"`, `Sign-in expired` with `"Reconnect to <Name>"`, `Checking…` (also while the saved servers are loading, or when refreshing them failed), `Can't connect`, or the CLI's own status (`Enabled`, `Connected`, `Needs sign-in`, `Off`, …) with a `Claude` / `Codex` badge for a CLI server whose whole name is one of the app's aliases; tiles follow connector changes made in other tabs; then `--role region --name "MCP servers"` with the table and `"Add server"` (custom server form) |
| Plugins sign-in | in `--role region --name "Plugins"`, HTTP rows added in Fabs Bot read `Signed in` / `Needs sign-in` / `Sign-in expired` / `Sign-in failed` / `Can't connect` (with the reason under the name), with inline `"Sign in to <name>"` / `"Reconnect to <name>"`; `"<name> options"` adds `Sign in` / `Reconnect` / `Revoke access`; its `Accounts` item (or `"Manage <App>"` on a chat card) opens the app's page: `--role region --name "<App>"` with `"All plugins"`, `--role list --name "Accounts"` (one `listitem` per account with its state, `"Rename <name>"` → `--label "Account name"` + `Cancel` / `Save`, and the same `"<name> options"`) and `"Add another account"` → `--label "Account label"` + `Cancel` / `Connect`; dialog `--role dialog --name "Sign in to <name>"` with link `"Open sign-in page"` (opens a new tab), `--role status` (`Waiting for you to approve in the new tab…` / `Signed in to <name>.`), `--role alert` for errors, `"Try again"`, `"Done"` (or `--label "Account name"` + `Cancel` / `Save` when a new account's name was taken in the meantime), and for paste-back `--label "Address after approving"` + `"Finish sign-in"`; `--role table --name "Bot access"` with one row per bot and HTTP plugin, status `Ready, <n> tool(s)` / `Authentication required` / `Can't connect` / `Checking…` / `Not checked yet`, and `"Check <Bot> with <name>"`; Edit form adds `--label "OAuth client ID"` and `"Client secret"` |
| This PC section | `--role group --name "Pair your phone or laptop"` with `"Pair a device"`, then `"New link"` / `"Copy pairing link"`; `--role region --name "Paired devices"` with `"Remove <label>"` per device (`This device` marks your own); `--role switch --name "Tailscale HTTPS"` inside `--role group --name "Tailscale HTTPS"`; version badge `--text "v<version>"` beside the PC name |
| desktop launcher | `--role region --name "PCs"`; rows `--role group --name "PC <name>"` with `"Open"` / `"Forget <name>"`; form `--role form --name "Add a PC"` with `--label "Pairing link or address"`, `--label "Name (optional)"`, `"Connect"`; errors `--role alert` |

Other drivers:
- `browser click|hover|fill|press|wait|count|text` (`hover` moves the pointer to the target in steps, which opens tooltips and hover cards)
- `api <METHOD> <path> [json]`
- `threads`
- `usage [--thread <id>] [--bot <id>] [--json]`: per-turn prompt-cache telemetry from `GET /api/usage` (owner-only). One row per finished bot turn: `resumed`, the first 8 hex of the harness `prefix` hash (system prompt + offered MCP tool schemas + plugin ids), `break` when a resumed session's prefix changed since its last turn, tool count, system prompt bytes (`sysB`), `in` (uncached input), `read` / `write` (cache read / cache write), `out`, `hit%` and `cost` (Claude only; Codex reports none). The last line sums them. `--json` prints the raw `{ turns, summary }`.
- `paths` (scratch dirs for checking files on disk)
- `logs`
- `pair-check`: the remote-device auth matrix over the tailnet, including app pairing with `POST /pair` and paging a long chat with `limit` and `before`; needs `--tailnet`. `--expiry` waits 5 minutes to check that a link expires.
- `serve-shim state|log|occupy <port>|fail <stderr>`: inspect or rig the simulated serve config.
- `serve-check`: the Tailscale HTTPS auth matrix.
- `server stop|start`: stop the run's server (and any bot CLI mid-turn) and start it again on the same port and data, for offline behavior.
- `oauth-mcp start|state|expire|log|stop`: a loopback MCP server behind OAuth for plugin sign-in, stopped by `cleanup`. See [Plugin sign-in](features/plugin-sign-in.md).
- `claude-creds`: read-only count and fingerprint of the `mcpOAuth` key names in `~/.claude/.credentials.json`, to show a run didn't add any.
- `browser … --tab <text>`: drive the tab whose address contains `<text>` (a sign-in page opened in a new tab); `browser close --tab <text>` closes it.

### Desktop app

```sh
$C desktop start [--fresh]          # Electron inside a virtual kwin_wayland compositor; nothing reaches the screen
$C desktop menu "Switch PC…"        # click a real application-menu item
$C desktop stop
```

- While the app runs, `browser` actions drive its newest window. `browser open` is refused; drive the launcher instead.
- The app gets this run's port and its own data dir. `--fresh` wipes saved PCs and cookies.
- `browser fill --value @pair-link` makes a fresh one-time pairing link and types it; `--value @tailnet-url` types the bare tailnet address. Neither appears anywhere (needs `--tailnet`).

Real bot turns cost money and take time (usually 3–30 s on haiku). Wait on observable state with `$C wait` or `browser wait`, never fixed sleeps. Phrase prompts so the bot must use the tool you are proving, for example "share it with share_file" or "use ask_user".

Bots load only six fabsbot tools up front (`set_status`, `ask_user`, `share_file`, `message_bot`, `tool_search`, `tool_call`, plus `approve` for Claude in "ask" mode); the rest they find with `tool_search` and run through `tool_call`. `$C thread` and the chat show the inner tool (`[tool fabsbot · tool_search done] [tool fabsbot · schedule_routine done]`). Teammates, group members, saved secret names, webhook status and broken plugins reach a bot as a `<context>` block on its turn, only when they changed, so renaming or adding a bot must not show `break` in `$C usage`.

## Evidence

Put everything under the run's artifacts dir, using paths relative to it: `--path <feature>/<step>.png`.

- **UI proof** is an ARIA snapshot plus a screenshot of the same state with the same basename (`x.aria.txt` + `x.png`):
  ```sh
  $C browser snapshot --role region --name "Thread with Chief" --path direct-chat/thread.aria.txt
  $C browser screenshot --path direct-chat/thread.png
  ```
- **Thread proof** is `$C thread <id> > …/thread.txt` (redacted). It shows which tools actually ran.
- **Side-effect proof** reads the result back from a second place. A file shared in chat must also appear on disk (`$C paths` → `workRoot/<bot-slug>/…`) and in the bot's desk. A sent message must survive `browser open /` (a reload).

Proof standards:
- Exercise the real user path: the sidebar, the composer, and the cards in the browser. Use the API only for seeding and for reading back.
- Capture the action and the resulting state, not just the final screen.
- Verify side effects as well as what's visible.
- No mocks: the agent CLIs are the product.
- When a bot answers in prose instead of using the tool you asked for, that's a failed drive. Rephrase and retry; don't count prose as proof.

**Privacy.** The user's Tailscale hostname, tailnet IPs, pairing codes, and device tokens must never land in shared evidence, PRs, or chat.
- The harness redacts them from everything it prints and snapshots.
- Screenshots mask the PC-name chip, any text with this PC's own name (the offline banner shows it), the pairing QR, and the pairing link by default (`--no-mask` to opt out locally). Text output redacts this PC's name to `<pc>`.
- `pair-check` and `browser pair` resolve the tailnet URL and make pairing links internally.
- Don't screenshot the "This PC" section unmasked.
- Before anything leaves the machine, run `$C privacy-check`. It scans text artifacts and flags any PNG that lacks a clean `.aria.txt` twin.
- A clean ARIA twin can't prove every pixel is private, especially when the snapshot covers less than the screenshot. Look at each screenshot yourself before sharing it.
- Redaction and scanning share one rule set in `scripts/privacy.mjs`. After changing it, run `bun test ./.claude/skills/verify-fabs-bot/scripts/privacy.test.ts`.

## Cleanup

```sh
$C cleanup
```

What it does:
- stops the browser and the server by process group, using pids recorded at launch (never by process name), which also takes down any bot CLI mid-turn;
- deletes the run's scratch dir (database, desks, profile);
- prints `evidence kept: .verify/artifacts/<run> (N entries)`.

Check that line, or `ls` the dir: cleanup must never eat the proof. Run cleanup after failed iterations too.

## Helpers

- `scripts/control-fabs` (Bun): every command above; `$C help` lists them.
- `scripts/webhook-receiver.ts` (Bun): a loopback endpoint for [outgoing webhooks](features/webhooks.md) that logs each request and answers 202, 500 or hangs.
- `scripts/link-sites.ts` (Bun): the made-up `.test` websites for [link previews](features/link-previews.md), loaded before the server by `launch --link-sites`.
- `scripts/browser-driver.mjs` (Node): the browser half, invoked by `control-fabs browser …`. It exists because Playwright's CDP websocket hangs under Bun. Don't call it directly.

## Feature map

[`features/README.md`](features/README.md) indexes the user-facing features and how to prove each one. A proof that drives only one convenient entry point is incomplete when the map lists others. Keep the map honest as the app changes; the maintenance loop is cursor/plugins `pstack/skills/maintain-verification-skill`.
