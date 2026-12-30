# Sidebar rail

On desktop the panel button at the top left of the main pane header collapses the sidebar into a slim icon rail, and the same button expands it again. The rail keeps the team lead (with its star badge) and the pinned chats at the top, a thin line, one icon per other bot and group chat below it, and New bot, Search, Plugins, Limits, the PC menu and Settings at the bottom. Hovering or focusing any icon shows a card to its right with the name and up to two lines of the latest message or status (`No messages yet` when there is none). The choice is saved on this device and survives reloads. Phones (under 768px) always get the full list, whatever was saved.

## Sub-features

- `rail-toggle` collapses with `Collapse sidebar` and expands with `Expand sidebar`. It is one button (`#sidebar-toggle`) in the main pane header: the open thread, `New bot`, a full-pane bot screen, or the empty `Pick a bot` view, never a side chat. It doesn't move when toggled, so focus stays on it.
- `rail-window-controls` keeps the desktop app's `Window controls` (`Minimize`, `Maximize` / `Restore`, `Close`) at the top left of the sidebar: full size when expanded, compact and side by side inside the 72px rail.
- `rail-items` keeps every sidebar handle: `Bot <Name>` and `Thread: <title>` buttons with `aria-current="page"` on the open chat, the `Pinned` group with the `Team lead` group inside, and the `Needs you` / `Unread` dots on the icons.
- `rail-preview` shows the hover card (`--role tooltip`) with a small avatar, the bold name, and the latest preview, live status, or `No messages yet`. The bottom buttons and the toggle show their label. After a pin or a delete by keyboard, the icon that gets the focus shows no card, so it doesn't cover `Expand sidebar`.
- `rail-persist` saves the choice in `localStorage.sidebarCollapsed` (`"1"` when collapsed, absent when expanded).
- `rail-phone` ignores the saved choice under 768px: the full list and pinned tiles show and no toggle exists.

## How to get to it (user POV)

- Desktop: the panel icon at the top left of the chat header, left of the centered pill (beside `Back` in a backchannel).

## Driving it with control-fabs

Preconditions: a launched instance with `seed`, a team lead (`$C api PUT /api/bots/<id> '{"isTeamLead":true}'`), and ideally one group (`$C api POST /api/threads '{"botIds":[…two ids…],"title":"Design review"}'`).

- **Collapse.** `$C browser click --role button --name "Collapse sidebar"`, `$C browser wait --role button --name "Expand sidebar"`. `browser eval` reads the `aside[aria-label=Bots]` width as `72` and `localStorage.sidebarCollapsed` as `"1"`. Snapshot `--role complementary --name "Bots"`: `group "Pinned"` holding `group "Team lead"`, `navigation "Chats"` with the other bot and thread buttons, then `New bot`, `Search`, `Plugins`, `Limits`, `PC <pc>`, `Settings`.
- **Hover card.** `$C browser hover --role button --name "Bot Design"`, then `$C browser wait --role tooltip --name "Design <latest preview>"`. A group with no messages reads `"<title> No messages yet"`.
- **One toggle.** `browser eval "document.querySelectorAll('#sidebar-toggle').length"` is `1` in a thread, New bot, a full-pane screen and the empty view; `document.activeElement.id` is `sidebar-toggle` after a click or Enter.
- **Centered pill.** At 1440x900 and 1024x768, expanded and collapsed, the `#open-desk` pill's center matches the chat header's center (`getBoundingClientRect`, 0px off).
- **Narrow desk.** At 800px wide with the desk open, `#sidebar-toggle` is still visible in the chat header.
- **Window controls.** In `$C desktop start`, snapshot `--role group --name "Window controls"` in both states: three buttons in one row (equal `top` in `getBoundingClientRect`), inside 72px on the rail.
- **Plugins.** Hover `--role button --name "Plugins" --exact` for its tooltip, click it: Settings opens with `--role navigation --name "breadcrumb"` reading `Settings / Plugins`. The expanded sidebar has no `Connect apps` button (`browser count --role button --name "Connect apps"` is `0`).
- **Persist.** `$C browser open /` still shows `Expand sidebar`.
- **Expand.** Click `Expand sidebar`: the width is `320` and `localStorage.sidebarCollapsed` is `null`.
- **Focus.** After Settings or Limits close from the rail, focus is `open-settings` / `open-limits`. After `Plugins`, it is `Plugins`.
- **Dark.** `browser eval "localStorage.setItem('theme','dark')"`, `browser open /`, repeat.
- **Phone.** Set `localStorage.sidebarCollapsed` to `"1"`, restart the browser at `--viewport 430x932`, `browser open /`: the full list shows and `browser count --role button --name sidebar` is `0`.

## Gotchas

- Use `browser hover`, not `.focus()` from `eval`, for the bot cards: it moves the pointer in steps like a real mouse, which Radix needs to hand the card from one icon to the next.
