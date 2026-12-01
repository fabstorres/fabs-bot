# Inline HTML visuals

A bot can show an HTML chart, diagram, mockup or small interactive tool right inside its chat reply, either through the `show_html` tool or through Codex's `visualize` skill. The visual renders inside a sandboxed frame that sizes to its content, follows Light, Dark and System themes live, widens up to 1024 px when marked wide, opens larger in a dialog, stays available after server restarts or deletion of the original desk file, and shows a compact fallback when the file is gone or the PC is offline. Raw visualization markers and private-use delimiter characters never appear in bot replies, previews or tool reads, while marker text written by the user stays untouched.

## Sub-features

- `visual-tool` renders an HTML file inline when any bot calls `show_html`, copying it so deleting the original desk file or restarting the server does not break the chat.
- `visual-codex` converts Codex `visualize` skill markers in place, preserving surrounding text and hiding private-use characters even while streaming.
- `visual-isolation` sandboxes the frame with `sandbox="allow-scripts"` only (opaque `null` origin) and enforces a strict CSP response header with `connect-src blob: data:` (blocking network fetches to the app or outside origins) and `frame-ancestors 'self'`, keeping links inert and blocking parent DOM access, cookies, storage and requests to `/api`, `/ws` or `/files`.
- `visual-theme` matches Light, Dark and System themes on load and switches live without reloading the frame.
- `visual-layout` matches chat bubble width for regular visuals, expands up to 1024 px for wide visuals on desktop, and keeps both full-width with zero horizontal page scroll at `430x932`.
- `visual-open` opens the visual larger in `--role dialog --name "<title>"` via `--role button --name "Open <title>"`, returning focus on Escape.
- `visual-scroll` keeps a growing visual in view when at the bottom of the chat and does not pull the user down when scrolled up.
- `visual-fallback` shows a `--role status` message instead of a broken frame when the stored file is gone or the PC is offline, and cleans raw markers in previously stored bot messages at display time.

## How to get to it (user POV)

- Ask any bot (Claude, Codex, or others) to create an inline HTML chart, diagram or interactive visual in chat (`show_html` or Codex's `visualize` skill).
- Interact directly with controls inside the visual frame.
- Click `Open` on the visual header to inspect it larger in a dialog; press Escape or click close to return.
- Switch Light / Dark / System in Settings → Appearance while a visual is open.

## Driving it with control-fabs

Preconditions:

- Baseline state from the map README.
- `claude` is logged in (`Chief` runs `claude-haiku-5-5`). For `visual-codex`, `codex` is logged in (`Engineer` uses an available Codex model).

- **Claude `show_html` visual.** Open `Bot Chief`, send a prompt asking Chief to write an interactive HTML file in its desk and display it inline with `show_html` (with a title), grab `<T>`, then run `$C wait <T> --for html` and `$C wait <T> --for idle`. `$C thread <T>` shows `[tool fabsbot · show_html done]` and `[html "<title>" id=<fileId>]`. `$C browser wait --role group --name "Visual: <title>"` passes.
- **Codex `visualize` skill visual.** Open `Bot Engineer`, send a prompt asking Engineer to create an inline visualization using its `visualize` skill, grab `<T2>`, then run `$C wait <T2> --for html` and `$C wait <T2> --for idle`. `$C thread <T2>` shows `[html "<title>" ...]` with no `U+E200`, `U+E201` or `U+E202` characters in the message or thread preview (`$C threads`).
- **Open larger dialog.** Click `--role button --name "Open <title>"` and verify `$C browser wait --role dialog --name "<title>"` passes with a larger `iframe[title="<title>"]`. Press Escape; the dialog closes.
- **Theme switch.** Open Settings → Appearance, switch `--role combobox --name "Theme"` between `Light` and `Dark`, close Settings, and confirm the visual frame updates its `dark` class and colors without reloading.
- **Phone viewport.** Restart the browser with `$C browser start --viewport 430x932`, reopen the thread, and confirm both regular and wide visuals fit inside the viewport with `document.documentElement.scrollWidth <= window.innerWidth`.
- **Persistence and deleted original.** Delete the original `.html` file from the bot's desk (`$C paths` → `workRoot`), run `$C server stop` then `$C server start`, reload with `$C browser open /`, and confirm the visual still renders from its stored copy.
- **Isolation.** With an HTML visual that probes `window.origin`, `window.parent.document`, `document.cookie`, `localStorage`, and `fetch("/api/bots")`, confirm `window.origin === "null"` and every parent/storage/API access fails, confirm `GET /files/<fileId>?visual=1` returns `Content-Security-Policy` containing `connect-src blob: data:`, `frame-ancestors 'self'` and `sandbox allow-scripts`, and confirm app HTML responses (`/`, SPA fallback) send `Content-Security-Policy: frame-src 'self'` so framed scripts cannot navigate to another origin.
- **Fallback and stored raw markers.** Remove a visual's stored file from `dataDir/files/<fileId>` and reload: `--role group --name "Visual: <title>"` shows `This visual is no longer available.` and `Open <title>` is disabled. Seed a bot message containing raw `U+E200` + `visualize` + `U+E202` + JSON + `U+E201` text in SQLite and reload: no raw marker characters render in chat or the sidebar preview.

## Gotchas

- `show_html` rejects non-`.html`/`.htm` files, directories, and files over 1 MB; a Codex marker pointing to an invalid or missing file turns into a plain line (`This visual couldn't be loaded.`) without failing the turn.
- Because the frame has `sandbox="allow-scripts"` without `allow-same-origin`, inspecting inside the iframe from Playwright requires `page.frameLocator('iframe[title="..."]')` rather than `contentDocument` from the parent window.
- When verifying the offline fallback, stopping the server while a visual is already rendered keeps the already-loaded iframe in place; switch to another bot and back (or click `Open` while offline) to exercise the offline fallback.
- `control-fabs browser start` passes `--hide-scrollbars` to Chromium, which hides scrollbar-induced width/height feedback bugs that show up with classic visible scrollbars (including the Electron app on Linux). To verify scrollbar behavior, launch Chromium via `playwright-core` with `ignoreDefaultArgs: ["--hide-scrollbars"]`, `viewport: null`, and `--window-size=1440,1000` against the isolated instance URL.
- `control-fabs browser start --viewport 430x932` sets a forced 2x device scale factor that does not propagate into sandboxed iframes, causing framed visuals to lay out twice as wide inside the harness browser. Check narrow phone visuals in Playwright with `deviceScaleFactor: 1` (e.g. `viewport: { width: 430, height: 932 }, deviceScaleFactor: 1`, or a narrow window with `viewport: null`) instead.
