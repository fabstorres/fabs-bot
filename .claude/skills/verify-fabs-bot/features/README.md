# Fabs Bot verification map

This directory is the maintained source for verifying the user-facing behavior of Fabs Bot. Read this index before driving the app, then use the matching feature file as the recipe. `$C` below means `.claude/skills/verify-fabs-bot/scripts/control-fabs`, run from the repo root.

## Baseline preconditions

- Launch with `$C launch`, which gives a loopback-only isolated instance at `http://127.0.0.1:<port ≥ 4870>`. [Pairing and access](./pairing-and-access.md) and [desktop app](./desktop-app.md) need `$C launch --tailnet`. [Tailscale HTTPS](./tailscale-https.md) needs `$C launch --tailnet --tailscale-shim`.
- `$C doctor` reports no `FAIL`, including `isolated work root confirmed`.
- `$C seed` has created `Chief`, `Design`, and `Careful` (Claude, `claude-haiku-5-5`). `Engineer` (Codex) appears too when Codex is installed. The starter bot `Chief of Staff` is there from launch.
- Every bot's direct chat opens with a greeting card (`Question: What should I own for you?`). It never raises `Needs you`, and `$C wait --for question` ignores it.
- On desktop, `$C browser open /` lands in the most recent chat.
- `$C browser start` is running at `1440x900` unless the recipe says `430x932`, and `$C browser open /` shows `--role button --name "Bot Chief"` in the sidebar.
- Never drive an instance this run did not launch. The user's own instance on port 4800 is off limits.

## Driving conventions

- Start every recipe from the baseline state unless its preconditions say otherwise.
- Prefer ARIA roles and accessible names (the handle table in `SKILL.md`) over CSS selectors or positions.
- Treat every command as literal. Keep quoted names and flags unchanged.
- Drive behavior through `$C browser …`. Use `$C api` and `$C seed` only for setup and read-back.
- Bot turns are real CLI runs. Wait with `$C wait <threadId> --for …` or `$C browser wait`, never fixed sleeps.
- Get the open thread's id with `$C browser eval "document.querySelector('[role=region][data-thread-id]').dataset.threadId"`.

## Proof and skip reporting

- Capture the user action and the resulting state, not only the final screen.
- UI proof is an ARIA snapshot plus a screenshot with the same basename (`<feature>/<step>.aria.txt` and `.png`) showing the Fabs Bot sidebar, chat, or desk panel.
- Thread proof is `$C thread <id>`. It must show the tool the recipe asked for (for example `[tool fabsbot · share_file done]`).
- Mutation proof includes a second, read-only view: the file on disk via `$C paths`, the bot's desk, or the same thread after `$C browser open /`.
- Record the feature ID and entry point with every artifact (directory and file names do this).
- Report an unreachable path with the attempted command and the unmet precondition: CLI not logged in, Tailscale down, Codex missing.
- Do not report a skipped entry point as verified through a different path.
- Run `$C privacy-check` before sharing any artifact.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior. It then uses exactly four H2 sections, in this order:

1. `Sub-features`: short IDs, one line per behavior.
2. `How to get to it (user POV)`: every user entry point.
3. `Driving it with control-fabs`: starts with `Preconditions:`, then labeled bullets that pair each user action with an exact command and the observable result.
4. `Gotchas`: traps that waste or invalidate a run.

Keep implementation details out of the map. Name only user paths, stable handles, required state, commands, and observable proof.

## Features

- [Direct chat](./direct-chat.md): open a bot from the sidebar, hand it work, watch it work, open the file it shares, find it in the desk panel and on disk, open the desk from the header pill, pause and resume routines from their switches, and the phone list → chat flow.
- [Message actions](./message-actions.md): the row beside a message with copy, copy message ID, read aloud and the time sent, by mouse, keyboard and long press.
- [Inline HTML visuals](./visuals.md): bots rendering sandboxed HTML visuals inline in chat via `show_html` or Codex's `visualize` skill, live light/dark theming, regular and wide widths on desktop and phone, page cards, the page viewer with its small chat, isolation, persistence, and offline/missing fallbacks.
- [Bot memory](./memory.md): the shared user profile, each bot's `MEMORY.md` and daily `notes/`, created up front and never overwritten, written by bots on request, browsable in the desk, and invisible to the prompt cache.
- [Teamwork](./teamwork.md): bot↔bot messaging shown as compact centered event lines that open the private backchannel, @mentions in a 1:1 that tag teammates without leaving it, rename and routine event lines, and group chats (sidebar rows, member switcher) driven by @mentions, shown as bot chips, where bots pass on messages that aren't for their role and card replies reach only the card's bot, plus bots starting groups and inviting teammates after your approval (or without it for the team lead), with rejected tool calls kept as failed steps in the thread dump.
- [Outgoing webhooks](./webhooks.md): a group's write-only webhook set up from `More` or from a bot's setup card, bots sending `{requestId, task}` to it with an optional signature, delivery cards that say received (not done) or why it wasn't delivered, retries that reuse the request id, approval for "ask" bots, and removal with the group.
- [Bot screen](./screen.md): each bot's own browser, watched as a live tile in the desk, expanded beside the chat, taken over and handed back, file uploads by the bot and by the user in control, the needs-you card for sign-ins, logins that persist, and the loading, offline and no-Chromium states on desktop and phone.
- [Bot computer](./computer.md): on Linux, each bot's own private desktop (KWin, else Xfce) with a brushed-silver, time-of-day wallpaper, where it starts programs and acts by screenshots and pixel clicks; one of screen and computer open at a time, the single desk tile that follows it, taking over and handing back, the needs-you card, shutting down, and the desk with neither desktop on desktop and phone.
- [Needs you](./needs-you.md): tap-to-answer question cards, Allow/Deny approval cards, Secrets cards that put an API key in the bot's environment, and the sidebar's `Needs you` dot.
- [Bots](./bots.md): the starter bot on a fresh install, create a bot in the New Bot pane (from scratch or a suggestion), the greeting card, inline settings with a label, the full editor with its model picker, and retiring.
- [Pairing and access](./pairing-and-access.md): unpaired devices are refused, a one-time pairing link signs in one device over Tailscale, an app pairs with the same code through `POST /pair`, long chats load in pages, This PC lists paired devices and removes any one of them, and the bot MCP endpoint stays loopback-only.
- [Tailscale HTTPS](./tailscale-https.md): the This PC switch that serves the app over HTTPS on its own port, leaves other apps' serve ports alone, and trusts only pairing.
- [Desktop app](./desktop-app.md): the Electron launcher, opening This PC or a remote PC by pairing link, staying signed in across restarts, the PC menu (switch PCs, change a PC's icon, Manage PCs…), Switch PC, forgetting a PC, and keeping PC pages away from the launcher's controls.
- [Always-on PC](./headless.md): on Linux, the installed app running without a window, starting at boot as a systemd user service, pairing other PCs from the terminal, and sharing one server with the app on the same PC.
- [Settings](./settings.md): the gear opens Settings as a dialog over the mounted chat with a section nav, search, a breadcrumb and close on desktop, list → section → back on the phone, and Appearance: the theme (System, Light, Dark) and the accent color (Neutral, Bot color).
- [Link previews](./link-previews.md): the Appearance switch that adds site icons to links in bot messages and a preview card on hover or focus, looked up by the PC, off by default, with slow, broken and home network addresses left as plain links.
- [Sidebar rail](./sidebar-rail.md): the desktop toggle that collapses the sidebar into an icon rail with the team lead and pinned chats on top, bot and group icons with hover preview cards, and New bot, Search, Plugins, Limits, PC menu and Settings at the bottom, saved across reloads and ignored on phones.
- [Sidebar pins](./sidebar-pins.md): pinning bots and groups as large tiles above the list, in the same order on every device, and the right-click menu on rows, tiles and rail icons (Pin, Mark as unread, Copy conversation ID, Delete).
- [Search palette](./command-palette.md): Ctrl+K or the Search button finds chats, actions and settings, with number keys for the first nine, and Ctrl+/ lists every keyboard shortcut.
- [Limits](./limits.md): the gauge next to the gear opens Limits, one page with how much of the Claude Code, Codex and Antigravity CLI usage windows is left, reset times, plan and credits, the not-installed, signed-out, too-old and error states (agy's driven by the `agy-usage-cli` stand-in), and Refresh.
- [Plugins](./plugins.md): the Plugins section's Apps tiles (Gmail, Google Drive, Google Calendar, Notion, Linear, Vercel, Sentry, GitHub, Browser) with Connect and sign-in states, then the MCP servers table of plugins added in Fabs Bot and inherited from Claude and Codex, with logos, Add server, Edit and Remove, filter, search and Rescan.
- [Plugin sign-in](./plugin-sign-in.md): signing in to an OAuth-protected HTTP plugin added in Fabs Bot (on the PC, by paste-back over the tailnet, or straight back over Tailscale HTTPS), refresh, expiry, reconnect and revoke, a client ID for services that don't register apps, and the Bot access table that checks each bot through its own CLI.
- [Providers](./providers.md): the Providers section that lists the agent CLIs, turns them on or off for the Brain picker, and sets each one's display name, binary path, launch arguments, and environment variables for every bot run, plus the Default model new bots start on.
- [Antigravity bots](./agy.md): bots on the Antigravity CLI through `agy acp`, Gemini CLI bots moving over with their chats and a `Pick a model` banner, models from `agy models`, resumed sessions, team tools, approval cards for commands and file changes, Stop leaving no agy process, and agy's own config left alone.
- [Cursor bots](./cursor.md): signing in to Cursor from Settings → Providers with a Cursor or Grok subscription, models from that plan, resumed sessions, team tools, approval cards for commands and plugins, long waits on a teammate, Stop leaving nothing running, and signing out.
- [iPhone app](./iphone-app.md): the iPhone client's connect screen, pairing by camera or pasted link with plain-words errors, the live list of bots and groups, search, the PC and settings page (light or dark, usage limits, paired devices, disconnect), the offline note, reconnecting after the background, going back when the PC removes it, and the chat screen (Markdown, questions, approvals, files, photos, Stop, paging, drafts, read state), driven in a simulator on a Mac.
- [Server offline](./server-offline.md): the banner above the composer when the PC's server stops answering or the device goes offline, what it blocks, the refused-send toast, recovery, and the first-load notice.
- [Usage limit waits](./usage-limit-waits.md): the `Continue after usage limits` switch, the quiet limit card with Cancel or Continue, the sidebar's `Continues at` line, continuing after the latest blocking reset, one bot at a time, across restarts, and what Cancel, Stop, a new message, routines, group rounds and helper bots do, driven by the `limit-cli` stand-in.
- [Restarts](./restarts.md): unfinished work picked back up after a stop or crash: waiting messages, cut-off replies that check what's done first and keep held-back steps, routines, bot-to-bot requests and group rounds, stopped work that stays stopped, giving up after three crashes (normal stops don't count), and stopping programs the bots left running.

Not yet mapped: running routines (settings → Routines → "Run now", or the desk panel's play button).
