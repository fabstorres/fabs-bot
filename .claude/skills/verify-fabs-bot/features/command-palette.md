# Search palette

`Ctrl+K` (`⌘K` on a Mac) or the round Search button opens one search over chats, actions and settings. It takes the place of the old search field in the sidebar. `Ctrl+/` opens a sheet with every keyboard shortcut.

## Sub-features

- `palette-open` opens from the keys, the Search button at the top of the sidebar, and the same button on the rail. The button's tooltip shows the shortcut.
- `palette-chats` lists bots and groups in the sidebar's order: the team lead, the pins, then the rest. Typing matches the name, the label, the description and the last message. When the match isn't in the name, the text that matched shows below it. Picking a chat does the same as clicking its row, so it also clears an `Unread` mark set by hand.
- `palette-same-name` adds a line when chats share a name: a bot's label and description, or `Group` and its members.
- `palette-offline` dims the bots and `Mark as unread` while the PC is offline, and they can't be picked. Groups, actions and settings still work. If a bot's chat can't open, a note says so.
- `palette-highlight` always has one result highlighted, and `aria-activedescendant` points to it. When that result goes away, the next one is highlighted.
- `palette-late` ignores a slow answer for a bot's chat once you have opened something else or a dialog is open. A click in the sidebar works the same way.
- `palette-held-enter` does nothing more while Enter stays down after a pick, or after opening the search with Enter on its button. A held Enter never sends a message anywhere in the app.
- `palette-actions` holds `New bot`, `Mark as unread` (only with a chat open, with its name below; it marks that chat, also when the bot has a newer one), `Keyboard shortcuts`, `Connect apps` (Settings, Plugins), `Limits`, and `Collapse sidebar` / `Expand sidebar` (not on the phone layout).
- `palette-settings` holds one row per Settings section and matches the same words as the search in Settings (`tailscale` finds This PC).
- `palette-order` puts name matches first, so `limits` picks the action and not a chat that mentions limits.
- `palette-numbers` opens the first nine chats and actions with `Ctrl+1` to `Ctrl+9`. The numbers follow the results while typing. In the desktop app they also work with the palette closed. In a browser they then switch tabs, as usual. The hints are hidden on touch screens.
- `palette-layers` keeps one dialog at a time. While another dialog or a menu is open, the shortcuts do nothing. While you control a bot's screen, the keys go to the bot.
- `palette-over-drawer` opens over a desk or a group's drawer, and Escape closes only the search, also while Escape stays down. On the phone layout, and wherever the drawer floats over the chat, picking a chat or `New bot` closes the drawer.
- `palette-focus` returns focus to where it was after Escape or a click outside. If it was on a chat that has moved to or from the pins since, focus goes to its new place. The same goes for Settings and Limits opened from the search.
- `shortcuts-sheet` lists the shortcuts in four parts. In the desktop app `Anywhere` also has the number keys and `Switch PC`, and on a Mac `Toggle full screen`.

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
- **Held Enter.** Leave a draft in a group, open another chat, then pick the group in the search with Playwright's `keyboard.down("Enter")` five times (the repeats have `repeat: true`) and one `keyboard.up`. Block `POST **/messages` with `page.route`: nothing is sent and the draft stays. A fresh Enter sends. Also try it on `Mark as unread` from a focused row, on `Keyboard shortcuts`, and on `New bot` with a name filled in.
- **Slow lookup.** Hold `**/direct` with `page.route`, pick a bot, open `New bot` and type a name. Release it: the form and the name stay. Do the same with a click on the bot's row, and with Settings opened meanwhile.
- **Offline.** With the search open, call Playwright's `context.setOffline(true)`: the bots are `aria-disabled="true"`, and Enter and `Control+1` leave them alone. Online again, abort `**/direct` and pick a bot: `Couldn't open <Name>`.
- **Other layouts.** Send `Input.dispatchKeyEvent` over CDP with `modifiers: 2`: `key: "л", code: "KeyK"` and `key: "k", code: "KeyV"` open the search, `key: "t", code: "KeyK"` doesn't.
- **Same names.** Make two bots and a group with one name: each option has its own second line.
- **Highlight.** Open the first chat, open the search with it highlighted and delete that bot through the API: the next option has `aria-selected="true"`, and `aria-activedescendant` of the field is its id. Check the id after opening, after an arrow key and after typing too.
- **Focus from Settings and Limits.** At 1440x900 and 430x932, focus `Message`, pick `Connect apps`, `Appearance` or `Limits`, and press Escape: focus is on `Message`.
- **Other matches.** A bot's label, a word from its description and a word from its last message each find it.
- **Settings.** Fill `tailscale`: only `This PC` shows. Don't open that section for a picture.
- **Actions.** Run each one. `Mark as unread` puts `--role img --name "Unread"` on the open chat's row. `New bot` puts focus on `Name`.
- **No chats.** Delete every bot: a group that is left stays in the palette. Delete the group too: the palette has no `Chats` group and starts at `New bot`.
- **Number keys.** With the palette open, `$C browser press --key Control+2` opens the second row. With it closed in a browser, nothing in the app changes.
- **Desktop app.** In `$C desktop start`, `$C browser press --key Control+2` opens the second row with the palette closed.
- **No result.** Fill `zzz`: `Nothing matches "zzz".` Enter does nothing.
- **Layers.** With Settings, `Rename thread` or a chat menu open, `Control+k` and `Control+/` open nothing, and typed text stays.
- **Over a drawer.** At 1440x900 and 430x932, open a group's drawer and its `Members` tab, press `Control+k`, then Escape: the drawer stays and focus is back on the tab. At 430x932 the next Escape closes the drawer, with focus on `Open desk`. Pick another chat, and then the open one, with the drawer open at 430x932: the chat shows, not its drawer. Pick `New bot` there too and create one: its chat shows, not its desk. With a message's `More` menu open, `Control+k` and `Control+/` do nothing.
- **Members and slow answers.** Hold `**/direct`, click `Chat with <Bot>` on the `Members` tab, and pick another group in the search. Release it: the group stays open.
- **Sheet.** `$C browser press --key Control+/`, then snapshot `--role dialog --name "Keyboard shortcuts"`.
- **Phone.** At 430x932, Search opens the palette inside the window, without the sidebar action.

## Gotchas

- `--name "Search"` also matches `Search settings` while Settings is open. Use `--exact`.
- After a jump the message field only takes focus on a device with a mouse. A headless browser may report none (`matchMedia("(pointer: fine)")`), and then focus stays on the page.
- A window that loads at desktop width opens the latest chat and reads it, which clears marks another check set. Load it at 430x932 and widen it after, or run such checks alone.
- Drive the keys in one tab at a time. Several tabs of the same browser take focus from each other.
- `desktop start` needs `kwin_wayland`. Without it, put a small script with that name first on `PATH` that runs `weston --backend=headless --socket=<name> --idle-time=0` with the `--socket` it is given.
