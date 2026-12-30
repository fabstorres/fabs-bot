# Sidebar pins

Any bot or group chat can be pinned from a right-click on its row. Pinned chats sit above the list as large faces with the name below: one in the middle, two side by side, three or more in rows of three. The PC keeps the pins, so every device shows the same ones in the order they were pinned. The same menu marks a chat as unread, copies its conversation ID, or deletes it.

## Sub-features

- `pins-area` shows pinned chats as tiles that leave the list below. The open chat's tile is highlighted, and `Needs you` / `Unread` dots stay on the tile. While searching, everything is a row again.
- `pins-lead` keeps the team lead first with its star. Its menu has no `Unpin`. Its status line shows only while it is the only tile.
- `pins-sync` keeps the order across reloads and shows a change at once in other open browsers. Deleting a pinned chat closes the gap. The keyboard focus follows a chat that moves.
- `pins-rail` puts the pinned icons on top of the rail, above a thin line. In a short window the pins and the list each scroll, and the buttons at the bottom stay in view, as in the full sidebar.
- `menu-open` opens the menu with a right-click, a long-press or Shift+F10 on a row, a tile or a rail icon.
- `menu-unread` marks a chat as unread, the open one too. The dot stays through new replies until the chat is opened again or the user writes in it, also when the reply ends before the server has answered the request. The PC keeps the mark (`markedUnread` in `$C api GET /api/threads`), so watching the chat or coming back to it in another browser doesn't clear it either. The iPhone app doesn't know the mark: a marked chat that is open there is read as soon as it changes. Opening a marked chat again shows the `Unread` line above the first reply that came after the mark, even one you watched arrive (`chat-unread` in [direct-chat.md](direct-chat.md)). An unread chat offers `Mark as read`.
- `menu-copy` copies the conversation ID, also on a plain HTTP address. When a bot has several 1:1 chats, this and `Mark as unread` use the open one, or else the latest.
- `menu-delete` asks first. For a group it is the same dialog as `More` → `Delete thread`. For a bot it says what is lost and what stays. If that chat was open, the main pane shows `Pick a bot to chat with.`; any other open chat stays. A note says `“<name>” was deleted`. The dialog stays open while another browser pins or unpins the chat. If someone else deletes the chat first, the dialog closes with the same note. Focus then moves to a nearby chat.
- `deleted-offline` closes the chat of a bot or group that was deleted while this browser was disconnected, as soon as it is back.

## How to get to it (user POV)

- Right-click a row, a tile or a rail icon. On a phone, press and hold. On the keyboard, focus it and press Shift+F10.

## Driving it with control-fabs

Preconditions: a launched instance with `seed` and one group (`$C api POST /api/threads '{"botIds":[…two ids…],"title":"Design review"}'`).

- **Open the menu.** `$C browser press --role button --name "Bot Design" --key Shift+F10`, then `$C browser wait --role menu --name "Chat menu"`. Focus is on the first item.
- **Pin.** `$C browser click --role menuitem --name "Pin" --exact`. `$C browser snapshot --role group --name "Pinned"` holds `Bot Design`, the `Chats` navigation doesn't, and focus is on the tile. Pin more to see one, two, three and four tiles.
- **Order.** `$C browser open /` keeps the order. `$C api PUT /api/pins/<bot or group id>` and `$C api DELETE /api/pins/<id>` change it while the page is open, and return the ordered ids.
- **Unpin.** The tile's menu reads `Unpin`; the chat goes back to its place in the list.
- **Mark as unread.** On the open chat, choose `Mark as unread`: its row shows `Unread`, `$C threads` reads `unread=1`, and `$C api GET /api/threads` has `"markedUnread": true`. Send the bot a message first and mark the chat while it works, because sending marks a chat as read. The reply keeps the dot and gets no line. Click the row: the dot goes, and `$C browser count --role separator --name "Unread"` prints `1`, above that reply. `markedUnread` is `false` again.
- **Delete a pinned bot.** Open its chat, choose `Delete`, then `$C browser click --role button --name "Delete" --exact`. The tile goes, the others move up, and `Pick a bot to chat with.` shows. After `$C browser open /`, no unnamed chat opens.
- **Dialog and another browser.** With the `Delete` dialog open, `$C api PUT /api/pins/<id>` and `$C api DELETE /api/pins/<id>` leave it open. `$C api DELETE /api/bots/<id>` closes it with `“<name>” was deleted`.
- **Deleted while offline.** Open a bot's chat, cut the page's connection (Playwright's `context.setOffline(true)`, then wait for `is offline`), delete the bot through the API, and turn it back on: `Pick a bot to chat with.` shows and its row is gone. The same goes for a group.
- **Short window.** At 1000x400 with four pins, in the full sidebar and in the rail, `Settings` is inside the window and `Pinned` and `Chats` scroll.
- **Slow or failed request.** Hold `/unread` with Playwright's `page.route` before it is sent, while a bot is replying. The dot stays after the reply and after the request goes through. If you choose `Mark as read` or click the row before that, the dot stays gone. If the held request is aborted instead, a note shows and the open chat is read again.
- **Older server.** Drop `pins` from the `hello` message with Playwright's `routeWebSocket`: the chats still show, without tiles.
- **Phone.** At 430x932 the same tiles show above the list.

## Gotchas

- While the menu or a dialog is open, the sidebar is hidden from role queries. Close it before you look for a row.
- The menu moves its focus a moment after each arrow key. Leave a short pause before Enter, or the item before it is chosen.
- `browser click` only sends the left button. For a real right-click, use Playwright's `click({ button: "right" })` on the run's CDP port (`state.json`, `browser.cdpPort`).
