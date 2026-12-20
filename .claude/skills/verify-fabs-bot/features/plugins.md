# Plugins

Settings → Plugins opens on **Apps**: a grid of logo tiles for the built-in services (Gmail, Google Drive, Google Calendar, Notion, GitHub, Browser), each showing whether it's connected, with a `Connect` or `Sign in` button. Below it, **MCP servers** is one table of every MCP server a bot can use. Rows come from three places: plugins added in Fabs Bot (passed to Claude and Codex bots that turn them on), plugins inherited from this PC's local Claude Code setup (used by Claude bots, marked with a `Claude` badge; claude.ai connectors are left out because every Claude call runs with `ENABLE_CLAUDEAI_MCP_SERVERS=false` unless the Claude provider env sets it), and plugins inherited from this PC's Codex setup (`~/.codex/config.toml`, used by Codex bots, marked with a `Codex` badge). Each row shows a logo (or a neutral server tile for custom and unknown servers), a type (`Web` or `Local`), and a status. A toolbar holds search, a source filter, and `Add server` (custom servers; built-ins are added from their tile).

## Sub-features

- `plugins-table` lists Claude rows (`Claude` badge, no `claude.ai` connectors, `Connected` check or `Needs sign-in` / `Failed` text), Codex rows (`Codex` badge, `Enabled` check, `Off` for a server switched off in Codex, `Needs sign-in` for an HTTP server Codex isn't logged in to) and Fabs Bot rows (`Added` check, `Custom` badge for custom servers, a `<name> options` menu). Fabs Bot HTTP rows show their sign-in state instead; see [Plugin sign-in](./plugin-sign-in.md).
- `plugins-icons` shows brand logos for Notion, Google Drive, Gmail, Google Calendar, Google Docs, GitHub and Browser (Playwright), and a neutral server tile for everything else.
- `plugins-apps` lists each built-in as `--role group --name "App <Name>"` in `--role list --name "Apps"`. A service with no row in the table offers `"Connect <Name>"` → the `Add <Name>` form → `Save` adds a row and the tile reads `Connected`. A Fabs Bot HTTP row needing sign-in shows `Needs sign-in` with `"Sign in to <Name>"` (the same sign-in dialog as the table). A service set up only in Claude or Codex shows that CLI's status with a `Claude` / `Codex` badge and no `Connect`. Removing the row brings `Connect` back.
- `plugins-shortcut` the in-chat `Connect to <App>` dialog's `"Apps"` link opens Settings on `Plugins`. The sidebar has no `Connect apps` button anymore.
- `plugins-add` opens `Add server` → the `Add Custom` form → `Save` adds a row.
- `plugins-row-menu` offers `Edit` (opens `Edit <name>` with the saved command or URL) and `Remove` (drops the row).
- `plugins-saved-values` keeps header and environment values on the server: `GET /api/connectors` and the save response carry names with empty values. Edit lists each saved name in `--role group --name "Headers"` / `"Environment"` (`--label "Headers <n> name"` / `"Headers <n> value"`, `"Add header"` / `"Add variable"`, `"Remove <name>"`) with an empty value whose placeholder reads `Saved`. A blank value keeps the saved one, a typed value replaces it, a removed row deletes it. Header names match the saved ones regardless of case. A new URL host or a new command keeps no saved values: their rows lose the `Saved` placeholder and the form reads `Saved values aren't sent to a new host.` / `aren't passed to a new command.` Two rows with the same name (case-insensitive for headers) show `--role alert` `<name> is listed twice. Remove one before saving.` and disable `Save`. Check details and turn errors replace saved values with `…`.
- `plugins-filter` narrows the table with `Filter plugins` → `All plugins` / `Added in Fabs Bot` / `From Claude` / `From Codex`, and `Search plugins` by name.
- `plugins-scan` reads the inherited list from `claude mcp list` and `codex mcp list --json` (each through the binary path, launch arguments and environment set in Providers) the first time the section opens, keeps it, and re-reads both with `Rescan` in the footer (`Scanning…` while it runs, then `scanned <time>`). A CLI that is missing or fails adds no rows. The footer reads `Claude Codex Already set up in each CLI, used automatically by bots on that CLI`.

## How to get to it (user POV)

- Sidebar gear → `Plugins` in the Settings nav, on desktop or phone (list → `Plugins`).
- The `"Apps"` link in a chat's `Connect to <App>` dialog.
- Settings search: `apps`, `mcp`, `connectors`, `gmail`, `notion`, `github`, … match `Plugins`.

## Driving it with control-fabs

Preconditions:

- A launched instance and a logged-in `claude` CLI, plus `codex` for the Codex rows. The inherited rows are the user's real local Claude Code MCP servers and Codex MCP servers, read-only. Never run `claude mcp add` / `codex mcp add|remove` or edit their config files to get more rows.

- **Open.** `$C browser click --role button --name "Settings" --exact`, `$C browser click --role button --name "Plugins" --exact`, `$C browser wait --role cell --name "Gmail"` (or any inherited name from `$C api GET /api/connectors/inherited`). Snapshot `--role region --name "Plugins"`: Claude rows read `<name> Web Claude Connected`, Codex rows `<name> Local Codex Enabled` (or `Off`).
- **Gmail and Google Calendar presets.** claude.ai Gmail / Calendar / Notion connectors no longer show as Claude rows, so the `Gmail` and `Google Calendar` tiles offer `Connect` unless this PC's local Claude Code config has its own Gmail or Calendar server.
- **Connect an app.** Snapshot `--role list --name "Apps"`: a tile per built-in, `Connect <Name>` on each with no row in the table. `$C browser click --role button --name "Connect Browser"`, `$C browser wait --role dialog --name "Add Browser"`, `$C browser click --role button --name "Save" --exact`: the `App Browser` tile reads `Connected`, a `Browser Local Added` row appears, and `$C api GET /api/connectors` lists it. For the sign-in state, add a `gcal` preset pointed at the [test OAuth server](./plugin-sign-in.md) (`$C api POST /api/connectors '{"name":"Google Calendar","preset":"gcal","kind":"http","url":"http://127.0.0.1:<p>/mcp","headers":{}}'`), reopen Plugins (the list loads when the section opens): the tile reads `Needs sign-in` with `"Sign in to Google Calendar"`, and approving the sign-in turns it to `Connected`.
- **Add a custom server.** `Add server` → `--label "Name"`, `--role button --name "HTTP URL"`, `--label "URL"` → `Save`: the row reads `<name> Web Custom Added` with the server tile.
- **Row menu.** `$C browser click --role button --name "<name> options"` → `Edit` opens `--role dialog --name "Edit <name>"` with the saved URL or command; `Remove` drops the row and a removed built-in's tile offers `Connect` again.
- **Saved values.** Give a plugin headers or variables, turn it on for a Haiku bot, and point it at a scratch MCP server whose tool reports which value it received (never the value itself). Edit → `Save` without typing: a fresh turn still gets the old values and the database keeps them. Type a new value in one row and `Remove <name>` another: the next turn reports the new value and the removed one missing. `grep` the responses of every `/api/connectors…` route for the values: none match.
- **Filter and search.** `Filter plugins` → `--role menuitemradio --name "Added in Fabs Bot"`: only Fabs Bot rows. `"From Codex"`: only rows with the `Codex` badge; `"From Claude"`: only `Claude` rows. `--label "Search plugins"` with `goo`: only names containing it.
- **Rescan.** Click `--role button --name "Rescan"`: it reads `Scanning…`, then `scanned <time>`.
- **Codex settings apply.** To see other Codex statuses without touching the user's Codex, write a throwaway `config.toml` in a scratch dir, set `CODEX_HOME` to that dir on the instance with `$C api PUT /api/providers/codex '{"env":{"CODEX_HOME":"<dir>"}}'`, then `Rescan`: the Codex rows switch to that file's servers (an HTTP server without a login reads `Web Codex Needs sign-in`, `enabled = false` reads `Off`). Clear the env var afterwards.
- **Dark and phone.** Settings → Appearance → `Theme` → `Dark`, back to `Plugins`. At `--viewport 430x932` the table fits without horizontal scroll: `browser eval` on `[data-slot=table-container]` gives `scrollWidth == clientWidth`.

## Gotchas

- The first visit runs `claude mcp list` (health checks take a few seconds) and `codex mcp list --json` side by side. Wait on an inherited cell, not on the empty state.
- `codex mcp list` doesn't health-check servers, so Codex rows show `Enabled`, not `Connected`.
- The inherited list is cached in the instance's database under the `plugins.inherited` setting. A fresh `launch` starts with no cache.
- Removing a row has no confirmation dialog.
