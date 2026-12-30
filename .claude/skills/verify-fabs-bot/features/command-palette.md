# Search palette

`Ctrl+K` (`⌘K` on a Mac) or the round Search button opens one search over chats, actions and settings. It takes the place of the old search field in the sidebar. `Ctrl+/` opens a sheet with every keyboard shortcut.

## Sub-features

- `palette-open` opens from the keys, the Search button at the top of the sidebar, and the same button on the rail. The button's tooltip shows the shortcut.
- `palette-chats` lists bots and groups in the sidebar's order: the team lead, the pins, then the rest. Typing matches the name, the label, the description and the last message. When the match isn't in the name, the text that matched shows below it. Picking a chat does the same as clicking its row, so it also clears an `Unread` mark set by hand.
- `palette-actions` holds `New bot`, `Mark as unread` (only with a chat open, with its name below; it marks that chat, also when the bot has a newer one), `Keyboard shortcuts`, `Connect apps` (Settings, Plugins), `Limits`, and `Collapse sidebar` / `Expand sidebar` (not on the phone layout).
- `palette-settings` holds one row per Settings section and matches the same words as the search in Settings (`tailscale` finds This PC).
- `palette-order` puts name matches first, so `limits` picks the action and not a chat that mentions limits.
- `palette-numbers` opens the first nine chats and actions with `Ctrl+1` to `Ctrl+9`. The numbers follow the results while typing. In the desktop app they also work with the palette closed. In a browser they then switch tabs, as usual. The hints are hidden on touch screens.
- `palette-layers` keeps one dialog at a time. While another dialog or a menu is open, the shortcuts do nothing. While you control a bot's screen, the keys go to the bot.
- `palette-focus` returns focus to where it was after Escape or a click outside. If it was on a chat that has moved to or from the pins since, focus goes to its new place.
- `shortcuts-sheet` lists the shortcuts in four parts. In the desktop app `Anywhere` also has the number keys and `Switch PC`.

## How to get to it (user POV)

- `Ctrl+K`, or Search next to `+` at the top of the sidebar, or Search on the rail.
- `Ctrl+/`, or `Keyboard shortcuts` in the palette.

## Driving it with control-fabs

Preconditions: a launched instance with `seed`, a team lead, one pin and one group.

- **Open.** `$C browser press --key Control+k`, then `$C browser wait --role dialog --name "Search"`. Snapshot the dialog: the `Chats` group has the sidebar's order, and the first nine chats and actions end in `Ctrl+1` to `Ctrl+9`.
- **Button.** `$C browser hover --role button --name "Search" --exact` shows `--role tooltip --name "Search Ctrl+K"`. Click it: the palette opens. `Escape`: `document.activeElement` is the button.
- **Jump to a chat.** Fill `--role combobox --name "Search"` with part of a bot's name, then `$C browser press --key Enter`: `--role region --name "Thread with <Name>"`. Do the same for a group.
- **Unread and pins.** Mark another chat, the open chat and a pinned one as unread from the right-click menu, then open each with Enter and with its number: `$C threads` reads `unread=0`, the dot goes and the page sends one `/read`, as with a click. Hold or abort `/unread` with Playwright's `page.route` and open the chat from the palette before it ends: the chat still ends up read. After every `Pin` and `Unpin`, the palette has the sidebar's order.
- **Pinned meanwhile.** Focus a chat's row, open the palette, run `$C api PUT /api/pins/<id>` and press Escape: focus is on the new tile. The same goes for `Control+/`.
- **Other matches.** A bot's label, a word from its description and a word from its last message each find it.
- **Settings.** Fill `tailscale`: only `This PC` shows. Don't open that section for a picture.
- **Actions.** Run each one. `Mark as unread` puts `--role img --name "Unread"` on the open chat's row. `New bot` puts focus on `Name`.
- **No chats.** Delete every bot: a group that is left stays in the palette. Delete the group too: the palette has no `Chats` group and starts at `New bot`.
- **Number keys.** With the palette open, `$C browser press --key Control+2` opens the second row. With it closed in a browser, nothing in the app changes.
- **Desktop app.** In `$C desktop start`, `$C browser press --key Control+2` opens the second row with the palette closed.
- **No result.** Fill `zzz`: `Nothing matches "zzz".` Enter does nothing.
- **Layers.** With Settings, `Rename thread` or a chat menu open, `Control+k` and `Control+/` open nothing, and typed text stays.
- **Sheet.** `$C browser press --key Control+/`, then snapshot `--role dialog --name "Keyboard shortcuts"`.
- **Phone.** At 430x932, Search opens the palette inside the window, without the sidebar action.

## Gotchas

- `--name "Search"` also matches `Search settings` while Settings is open. Use `--exact`.
- After a jump the message field only takes focus on a device with a mouse. A headless browser may report none (`matchMedia("(pointer: fine)")`), and then focus stays on the page.
- A window that loads at desktop width opens the latest chat and reads it, which clears marks another check set. Load it at 430x932 and widen it after, or run such checks alone.
- Drive the keys in one tab at a time. Several tabs of the same browser take focus from each other.
- `desktop start` needs `kwin_wayland`. Without it, put a small script with that name first on `PATH` that runs `weston --backend=headless --socket=<name> --idle-time=0` with the `--socket` it is given.
