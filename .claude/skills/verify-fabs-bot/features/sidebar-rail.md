# Sidebar rail

On desktop the panel button at the top of the sidebar collapses it into a slim icon rail, and the same button at the top of the rail expands it again. The rail keeps the team lead pinned at the top with its star badge, one icon per bot and group chat below it, and New bot, Limits, the PC menu and Settings at the bottom. Hovering or focusing any icon shows a card to its right with the name and the latest message or status (`No messages yet` when there is none). The choice is saved on this device and survives reloads. Phones (under 768px) always get the full list, whatever was saved.

## Sub-features

- `rail-toggle` collapses with `Collapse sidebar` and expands with `Expand sidebar`. Focus moves to the other button, so keyboard users stay on the toggle.
- `rail-items` keeps every sidebar handle: `Bot <Name>` and `Thread: <title>` buttons with `aria-current="page"` on the open chat, the `Team lead` group, and the `Needs you` / `Unread` dots on the icons.
- `rail-preview` shows the hover card (`--role tooltip`) with a small avatar, the bold name, and the latest preview, live status, or `No messages yet`. The bottom buttons and the toggle show their label.
- `rail-persist` saves the choice in `localStorage.sidebarCollapsed` (`"1"` when collapsed, absent when expanded).
- `rail-phone` ignores the saved choice under 768px: the full list, favorites and search show and no toggle exists.

## How to get to it (user POV)

- Desktop: the panel icon at the top left of the sidebar, next to the window controls.

## Driving it with control-fabs

Preconditions: a launched instance with `seed`, a team lead (`$C api PUT /api/bots/<id> '{"isTeamLead":true}'`), and ideally one group (`$C api POST /api/threads '{"botIds":[…two ids…],"title":"Design review"}'`).

- **Collapse.** `$C browser click --role button --name "Collapse sidebar"`, `$C browser wait --role button --name "Expand sidebar"`. `browser eval` reads the `aside[aria-label=Bots]` width as `72` and `localStorage.sidebarCollapsed` as `"1"`. Snapshot `--role complementary --name "Bots"`: `Expand sidebar`, `group "Team lead"`, `navigation "Chats"` with the bot and thread buttons, then `New bot`, `Limits`, `PC <pc>`, `Settings`.
- **Hover card.** `$C browser hover --role button --name "Bot Design"`, then `$C browser wait --role tooltip --name "Design <latest preview>"`. A group with no messages reads `"<title> No messages yet"`.
- **Persist.** `$C browser open /` still shows `Expand sidebar`.
- **Expand.** Click `Expand sidebar`: the width is `320` and `localStorage.sidebarCollapsed` is `null`.
- **Focus.** After Settings or Limits close from the rail, focus is `open-settings` / `open-limits`.
- **Dark.** `browser eval "localStorage.setItem('theme','dark')"`, `browser open /`, repeat.
- **Phone.** Set `localStorage.sidebarCollapsed` to `"1"`, restart the browser at `--viewport 430x932`, `browser open /`: the full list with `Search bots` shows and `browser count --role button --name sidebar` is `0`.

## Gotchas

- Use `browser hover`, not `.focus()` from `eval`, for the bot cards: it moves the pointer in steps like a real mouse, which Radix needs to hand the card from one icon to the next.
