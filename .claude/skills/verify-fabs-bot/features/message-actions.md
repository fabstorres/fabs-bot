# Message actions

Hovering a message shows a small row of icon buttons at its bottom: to the right of a bot's bubble, to the left of your own. The row takes no space, so nothing moves. Its `More` button shows the time the message was sent and opens a menu with `Copy`, `Copy message ID` and `Read aloud`. On touch, a long press on the bubble opens the same menu.

## Sub-features

- `actions-row` shows on hover, and while keyboard focus is anywhere in the message. If there is no room beside the bubble, card or visual, the row sits just below its bottom right corner.
- `actions-none` leaves time lines, system lines, exchange and routine lines, and a reply that is still streaming without a row.
- `actions-time` shows the time sent (`Today 11:17 AM`) as the tooltip of `More`.
- `actions-copy` copies the text as Markdown, with mentions as `@Name`, a deleted bot as `@deleted bot`, and no internal markers. Code and links are copied as shown, also when they contain mention syntax. A message with several bubbles copies all of them. A message without text has no `Copy`.
- `actions-copy-id` copies the ID the API uses for the message.
- `actions-read` reads the text without Markdown signs and leaves code blocks out. It only uses voices that run on the device. The item then says `Stop reading` until it ends. It stops when the message is gone from the screen: another chat, a deleted chat or message, also one deleted while this browser was offline.
- `actions-touch` opens the menu with a long press on a bubble. A tap or a scroll doesn't.

## How to get to it (user POV)

- Mouse: point at a message, then click `More`.
- Keyboard: Tab or Shift+Tab to `More` in a message, then Enter.
- Touch: press and hold a bubble.

## Driving it with control-fabs

Preconditions: a launched instance with `seed`, and a chat with a few user and bot messages.

- **Show the row.** `$C browser hover --selector "[data-author]" --nth 1`, then `$C browser hover --role button --name "More" --nth 2` (`--nth 0` is the thread header's, `--nth 1` belongs to the first message). `$C browser text --role tooltip` reads `Today <time>`.
- **Copy.** `$C browser click --role button --name "More" --nth 2`, then `$C browser click --role menuitem --name "Copy" --exact`. `$C browser wait --text "Message copied"` passes. To see what was copied, focus the composer and press `Control+V`, then read its `.textContent`.
- **Copy the ID.** Choose `Copy message ID` and compare with `$C api GET /api/threads/<thread>/messages`.
- **Keyboard.** Focus the composer and press `Shift+Tab` until the last message's `More` has focus. The row and the tooltip show. Enter opens the menu, Escape closes it and focus is back on `More`.
- **Read aloud.** Headless Chromium has no voices, so the item is missing. That is the right result there. To test it, add an init script with Playwright on the run's CDP port (`state.json`, `browser.cdpPort`) that replaces `window.speechSynthesis` and `SpeechSynthesisUtterance` with stand-ins, one voice with `localService: true` and one with `false`.
- **Touch.** In a Playwright context with `hasTouch` and `isMobile`, send `Input.dispatchTouchEvent` `touchStart`, wait 900 ms, then `touchEnd`.

## Gotchas

- A browser on a PC without a mouse reports `hover: none`, and then no hover style applies. `browser start` tells Chromium there is a mouse. Other browsers you start yourself need the same `--blink-settings` flag.
- The row is only added once the pointer or keyboard focus first reaches a message, which keeps long chats quick to open. Before that, a message has just a visually hidden `More` button, so `--role group --name "Message actions"` finds nothing.
- While the menu is open, the chat is hidden from role queries. Close it before you look for a row, or use a CSS selector.
- Browsers without CSS anchor positioning get the row below the message, with 24 px more room between messages. To test that, use a Chromium before 131, or serve the stylesheet with `anchor-scope`, `anchor-name`, `position-anchor` and `position-area` renamed. Browser flags no longer turn the feature off.
- Don't test real speech through this PC's sound output: it can be someone's speaker.
