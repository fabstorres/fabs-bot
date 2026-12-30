# Inline HTML visuals

A bot can show an HTML chart, diagram, mockup or small interactive tool right inside its chat reply, either through the `show_html` tool or through Codex's `visualize` skill. The visual renders inside a sandboxed frame that sizes to its content, follows Light, Dark and System themes live, widens up to 1024 px when marked wide, opens over the whole chat area, stays available after server restarts or deletion of the original desk file, and shows a compact fallback when the file is gone or the PC is offline. Documents people come back to (`show_html` with `page`) show as a card with a small preview instead, and open in the same viewer, where a small chat at the bottom keeps the conversation going. Raw visualization markers and private-use delimiter characters never appear in bot replies, previews or tool reads, while marker text written by the user stays untouched.

## Sub-features

- `visual-tool` renders an HTML file inline when any bot calls `show_html`, copying it so deleting the original desk file or restarting the server does not break the chat.
- `visual-codex` converts Codex `visualize` skill markers in place, preserving surrounding text and hiding private-use characters even while streaming.
- `visual-isolation` sandboxes the frame with `sandbox="allow-scripts"` only (opaque `null` origin) and enforces a strict CSP response header with `connect-src blob: data:` (blocking network fetches to the app or outside origins) and `frame-ancestors 'self'`, keeping links inert and blocking parent DOM access, cookies, storage and requests to `/api`, `/ws` or `/files`.
- `visual-theme` matches Light, Dark and System themes on load and switches live without reloading the frame.
- `visual-layout` matches chat bubble width for regular visuals, expands up to 1024 px for wide visuals on desktop, and keeps both full-width with zero horizontal page scroll at `430x932`.
- `page-card` shows a page as `--role group --name "Page: <title>"`: lines until it has loaded, then a scaled-down live preview that fades out, and a strip with an icon, the title and `Page`. The whole card opens it. The preview takes no clicks and gives back any focus its page grabs.
- `page-viewer` opens a page or a visual over the chat area in `--role region --name "<title>"`, over the whole screen at `430x932`. `Close page`, Escape (also from inside the page) and the browser's Back button return to the chat, at the same scroll position and with the focus on the card.
- `page-chat` keeps a small chat over the bottom of the viewer: the bot's last words or its live status, `Recent messages` with the same `More` button as in the chat, and the normal composer with the same draft. `Chat` hides it. A long page can scroll clear of it.
- `page-version` offers `Show new version` when the same bot has shown a newer page or visual with the same title in this chat. The open one stays until you press it.
- `visual-scroll` keeps a growing visual in view when at the bottom of the chat and does not pull the user down when scrolled up.
- `visual-fallback` shows a `--role status` message instead of a broken frame when the stored file is gone or the PC is offline, and cleans raw markers in previously stored bot messages at display time.

## How to get to it (user POV)

- Ask any bot (Claude, Codex, or others) to create an inline HTML chart, diagram or interactive visual in chat (`show_html` or Codex's `visualize` skill).
- Interact directly with controls inside the visual frame.
- Ask for a page you can come back to (a report, list or plan), then click its card.
- Click `Open` on the visual header to open it over the chat area; press Escape, Back or `Close page` to return.
- In a group, open its drawer, then `Library`, and click a page or visual.
- Write to the bot from the small chat while the page is open.
- Switch Light / Dark / System in Settings → Appearance while a visual is open.

## Driving it with control-fabs

Preconditions:

- Baseline state from the map README.
- `claude` is logged in (`Chief` runs `claude-haiku-5-5`). For `visual-codex`, `codex` is logged in (`Engineer` uses an available Codex model).

- **Claude `show_html` visual.** Open `Bot Chief`, send a prompt asking Chief to write an interactive HTML file in its desk and display it inline with `show_html` (with a title), grab `<T>`, then run `$C wait <T> --for html` and `$C wait <T> --for idle`. `$C thread <T>` shows `[tool fabsbot · show_html done]` and `[html "<title>" id=<fileId>]`. `$C browser wait --role group --name "Visual: <title>"` passes.
- **Codex `visualize` skill visual.** Open `Bot Engineer`, send a prompt asking Engineer to create an inline visualization using its `visualize` skill, grab `<T2>`, then run `$C wait <T2> --for html` and `$C wait <T2> --for idle`. `$C thread <T2>` shows `[html "<title>" ...]` with no `U+E200`, `U+E201` or `U+E202` characters in the message or thread preview (`$C threads`).
- **Page card.** Send Chief `Make me a page I can come back to: a reading list called "Autumn reading list", with ten made-up books and a one-sentence note each.` and run `$C wait <T> --for idle`. `$C thread <T>` shows `[html "Autumn reading list" page id=<fileId>]`, and `$C browser wait --role group --name "Page: Autumn reading list"` passes.
- **Viewer.** Click `--role button --name "Open Autumn reading list"` and verify `$C browser wait --role region --name "Autumn reading list" --exact`. The sidebar stays, `$C browser count --label "Message" --exact` is `1`, and `$C browser press --key Escape` closes it with `document.activeElement` back on the card. Open it again and use `$C browser eval "history.back()"`: the chat is still open.
- **Small chat and new version.** With the page open, fill `Message` with `Add an eleventh book, then show the page again.` and press Enter. The line above the composer shows the live status, then `--role button --name "Show new version"` appears while the old page stays. Click it: the new book is in the page and the button is gone. One Escape returns to the chat.
- **Sidebar with a page open.** Click another row, tile or rail icon: the page closes and that chat opens, and Back returns to the first chat without the page. Right-click the open chat and choose `Mark as unread` while the bot replies: the dot stays through the reply and `Close page`. Delete the open bot or group from the same menu: `Pick a bot to chat with.` shows, also after Back. In a group, deleting the bot that made the page leaves the page open.
- **Theme switch.** Open Settings → Appearance, switch `--role combobox --name "Theme"` between `Light` and `Dark`, close Settings, and confirm the visual frame updates its `dark` class and colors without reloading.
- **Phone viewport.** Restart the browser with `$C browser start --viewport 430x932`, reopen the thread, and confirm both regular and wide visuals fit inside the viewport with `document.documentElement.scrollWidth <= window.innerWidth`.
- **Persistence and deleted original.** Delete the original `.html` file from the bot's desk (`$C paths` → `workRoot`), run `$C server stop` then `$C server start`, reload with `$C browser open /`, and confirm the visual still renders from its stored copy.
- **Isolation.** With an HTML visual that probes `window.origin`, `window.parent.document`, `document.cookie`, `localStorage`, and `fetch("/api/bots")`, confirm `window.origin === "null"` and every parent/storage/API access fails, confirm `GET /files/<fileId>?visual=1` returns `Content-Security-Policy` containing `connect-src blob: data:`, `frame-ancestors 'self'` and `sandbox allow-scripts`, and confirm app HTML responses (`/`, SPA fallback) send `Content-Security-Policy: frame-src 'self'` so framed scripts cannot navigate to another origin.
- **Fallback and stored raw markers.** Remove a visual's stored file from `dataDir/files/<fileId>` and reload: `--role group --name "Visual: <title>"` shows `This visual is no longer available.` and `Open <title>` is disabled. Seed a bot message containing raw `U+E200` + `visualize` + `U+E202` + JSON + `U+E201` text in SQLite and reload: no raw marker characters render in chat or the sidebar preview.

## Gotchas

- `show_html` rejects non-`.html`/`.htm` files, directories, and files over 1 MB; a Codex marker pointing to an invalid or missing file turns into a plain line (`This visual couldn't be loaded.`) without failing the turn.
- Because the frame has `sandbox="allow-scripts"` without `allow-same-origin`, inspecting inside the iframe from Playwright requires `page.frameLocator('iframe[title="..."]')` rather than `contentDocument` from the parent window.
- When verifying the offline fallback, stopping the server while a visual is already rendered keeps the already-loaded iframe in place; switch to another bot and back (or click `Open` while offline, which shows the fallback in the viewer) to exercise the offline fallback.
- A new version is matched by bot and title. If the bot changes the title, there is no `Show new version`.
- `inert` and `pointer-events: none` do not stop a page's own script from calling `focus()`, so the card hands the focus back right after. A page that grabs it over and over can still cost a typed key.
- Chromium refuses ports 5060 and 5061 (`ERR_UNSAFE_PORT`): launch on another one.
- `control-fabs browser start` passes `--hide-scrollbars` to Chromium, which hides scrollbar-induced width/height feedback bugs that show up with classic visible scrollbars (including the Electron app on Linux). To verify scrollbar behavior, launch Chromium via `playwright-core` with `ignoreDefaultArgs: ["--hide-scrollbars"]`, `viewport: null`, and `--window-size=1440,1000` against the isolated instance URL.
- `control-fabs browser start --viewport 430x932` sets a forced 2x device scale factor that does not propagate into sandboxed iframes, causing framed visuals to lay out twice as wide inside the harness browser. Check narrow phone visuals in Playwright with `deviceScaleFactor: 1` (e.g. `viewport: { width: 430, height: 932 }, deviceScaleFactor: 1`, or a narrow window with `viewport: null`) instead.
