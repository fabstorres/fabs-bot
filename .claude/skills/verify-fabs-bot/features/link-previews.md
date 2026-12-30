# Link previews

With `Show link previews` on, a link in a bot's message shows the site's small icon before its text, and hovering or focusing it opens a card with the page's picture, title, up to three lines of text and address. The PC asks the website, never the browser. It's one setting for the PC, off by default. When a lookup fails, the link looks and works as it does with the setting off.

## Sub-features

- `link-previews-off` asks no website and leaves links as plain text. This is the default.
- `link-previews-switch` turns it on or off in Settings → Appearance, at once on every open window.
- `link-previews-icon` shows the site's icon, or a globe while the lookup runs and for a site without an icon that can be drawn.
- `link-previews-card` opens on hover and keyboard focus and closes on Escape. Clicking the card opens the link. A page without a picture gets a card without one. Leaving a link before its lookup ends opens no card later.
- `link-previews-touch` opens the link on a tap, with no card.
- `link-previews-copy` keeps the icon and the card's text out of `Copy`, `Read aloud` and text selected by hand; see [Message actions](./message-actions.md).
- `link-previews-failed` leaves a slow, broken, or private address (this PC, the home network, Tailscale), or a redirect to one, as a plain link.
- `link-previews-limits` leaves out links in your own messages, in a reply that is still being written, and links with a login or an unusual port.

## How to get to it (user POV)

- Settings → `Appearance` → `Show link previews`, then hover a link in a bot's message.

## Driving it with control-fabs

Preconditions:

- `$C launch --link-sites`, then the rest of the baseline state. The flag adds made-up `.test` sites to this run's server from `scripts/link-sites.ts`. No release contains them. Each request to them is one line in `<runDir>/link-sites.jsonl`.
- A finished bot message in `Bot Chief`'s chat that holds `https://ridgeline.test/coastal-walk` (icon, picture, text), `https://tides.test/` (no icon, no picture), `https://slow.test/` (answers after 30 s), `https://broken.test/` (HTTP 500), `https://inside.test/` (redirects to a home network address) and `http://192.168.1.1/`. Ask Chief to reply with those links as Markdown, without opening them.

- **Off.** `$C browser eval "document.querySelectorAll('[role=log] a :is(svg, img)').length"` reads `0`, and `link-sites.jsonl` doesn't exist.
- **Turn on.** Settings → `Appearance`, click `--role switch --name "Show link previews"`, close Settings. Ridgeline gets its icon and Tides a globe. Within 6 seconds the other four are plain links. `link-sites.jsonl` names no address on the home network, and its headers are only `accept`, `accept-encoding`, `host` and a neutral `user-agent`.
- **Card.** `$C browser hover --role link --name "<link text>"`, then `$C browser wait --role link --name "Preview: The coastal walk & where to stop"`. Capture `link-previews/card` in light and dark. Tides gives a card without a picture. Tab to a link to open its card, and press Escape to close it.
- **With the message buttons.** Hover a link, then move to the message's `More`: the card closes and the menu opens alone. `Copy` gives the message's Markdown, the same as with the switch off. On touch, a long press on a link opens only the menu.
- **Half-written links.** While a bot is still writing a reply with a link, `link-sites.jsonl` doesn't grow. It does once the reply is finished.
- **Off again.** Turn the switch off: icons go, and `$C api GET "/api/messages/<id>/link-preview?url=<encoded link>"` answers `Link previews are off.`
- **A real page.** Use only a neutral public page, such as `https://example.com/`: the card reads `Example Domain`, with a globe and no picture.

## Gotchas

- Results are kept for 6 hours, and failures for 10 minutes. Add a new query such as `?again` to a link to have it asked again, or run `$C server stop` and `start`.
- The `.test` sites exist only for the server. Clicking one opens a browser error page.
- `browser click` leaves the pointer on the link, so its card opens. Hover something else before the next capture.
- Near the top of the chat a card opens below its link. In a narrow window with a mouse it can cover the message's `More` until the pointer leaves the card.
