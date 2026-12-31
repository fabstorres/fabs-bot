# Sidebar rail

On desktop the panel button at the top left of the sidebar collapses it into a slim icon rail, and the same button on top of the rail expands it again. The rail keeps the team lead (with its star badge) and the pinned chats at the top, a thin line, one icon per other bot and group chat below it, and New bot, Search, Plugins, Limits, the PC menu and Settings at the bottom. Hovering or focusing any icon shows a card to its right with the name and up to two lines of the latest message or status (`No messages yet` when there is none). The choice is saved on this device and survives reloads. Phones (under 768px) always get the full list, whatever was saved.

## Sub-features

- `rail-toggle` collapses with `Collapse sidebar` and expands with `Expand sidebar`. It is `#sidebar-toggle`, first in the open sidebar's top row and on top of the rail, never in a chat or other header. It stays in about the same place, so two clicks on the same spot collapse and expand (on macOS the one on the rail sits below the traffic lights). The focus moves to the new button.
- `rail-items` keeps every sidebar handle: `Bot <Name>` and `Thread: <title>` buttons with `aria-current="page"` on the open chat, the `Pinned` group with the `Team lead` group inside, and the `Needs you` / `Unread` dots on the icons.
- `rail-preview` shows the hover card (`--role tooltip`) with a small avatar, the bold name, and the latest preview, live status, or `No messages yet`. The bottom buttons and the toggle show their label. After a pin or a delete by keyboard, the icon that gets the focus shows no card, and the card of the top pinned chat opens beside the rail, never over `Expand sidebar`.
- `rail-icons` are gray in the rail and in the open sidebar (the toggle, `Search`, `New bot`, `Plugins`, `Limits`, PC, `Settings`) and turn to the text color on hover, on keyboard focus and while the PC menu is open. The PC's name keeps the text color.
- `rail-persist` saves the choice in `localStorage.sidebarCollapsed` (`"1"` when collapsed, absent when expanded).
- `rail-phone` ignores the saved choice under 768px: the full list and pinned tiles show and no toggle exists.

## How to get to it (user POV)

- Desktop: the panel icon at the top left of the sidebar, beside `Search` and `New bot`, and on top of the rail.

## Driving it with control-fabs

Preconditions: a launched instance with `seed`, a team lead (`$C api PUT /api/bots/<id> '{"isTeamLead":true}'`), and ideally one group (`$C api POST /api/threads '{"botIds":[…two ids…],"title":"Design review"}'`).

- **Collapse.** `$C browser click --role button --name "Collapse sidebar"`, `$C browser wait --role button --name "Expand sidebar"`. `browser eval` reads the `aside[aria-label=Bots]` width as `88` and `localStorage.sidebarCollapsed` as `"1"`. Snapshot `--role complementary --name "Bots"`: `group "Pinned"` holding `group "Team lead"`, `navigation "Chats"` with the other bot and thread buttons, then `New bot`, `Search`, `Plugins`, `Limits`, `PC <pc>`, `Settings`.
- **Hover card.** `$C browser hover --role button --name "Bot Design"`, then `$C browser wait --role tooltip --name "Design <latest preview>"`. A group with no messages reads `"<title> No messages yet"`.
- **Twice on one spot.** Click `Collapse sidebar` with the mouse and click again without moving it: the sidebar is open again.
- **Hover, then expand.** On the rail, `browser hover` the top pinned bot, wait for its card, and check with `getBoundingClientRect` that it doesn't overlap `#sidebar-toggle`. Click `Expand sidebar`: the sidebar opens.
- **Icon colors.** `getComputedStyle` of `#open-settings` reads the `--muted-foreground` color, and `--foreground` once hovered or reached with Tab.
- **One toggle.** `browser eval "document.querySelectorAll('#sidebar-toggle').length"` is `1` in a thread, New bot, a full-pane screen and the empty view; `document.activeElement.id` is `sidebar-toggle` after a click or Enter.
- **Centered pill.** At 1440x900, 1024x768 and 800x760, expanded and collapsed, with the desk open and closed, in a 1:1, a group and a private channel, the `#open-desk` pill's center matches the chat header's center (`getBoundingClientRect`, 0px off).
- **Narrow desk.** At 800px wide with the desk open, `#sidebar-toggle` is still visible in the sidebar.
- **Window controls.** In `$C desktop start`, neither the sidebar nor the rail holds `--role group --name "Window controls"`; it stays at the top right of the window when you collapse and expand.
- **Plugins.** Hover `--role button --name "Plugins" --exact` for its tooltip, click it: Settings opens with `--role navigation --name "breadcrumb"` reading `Settings / Plugins`. The expanded sidebar has no `Connect apps` button (`browser count --role button --name "Connect apps"` is `0`).
- **Persist.** `$C browser open /` still shows `Expand sidebar`.
- **Expand.** Click `Expand sidebar`: the width is `320` and `localStorage.sidebarCollapsed` is `null`.
- **Focus.** After Settings or Limits close from the rail, focus is `open-settings` / `open-limits`. After `Plugins`, it is `Plugins`.
- **Dark.** `browser eval "localStorage.setItem('theme','dark')"`, `browser open /`, repeat.
- **Phone.** Set `localStorage.sidebarCollapsed` to `"1"`, restart the browser at `--viewport 430x932`, `browser open /`: the full list shows and `browser count --role button --name sidebar` is `0`.

## Gotchas

- Use `browser hover`, not `.focus()` from `eval`, for the bot cards: it moves the pointer in steps like a real mouse, which Radix needs to hand the card from one icon to the next.
