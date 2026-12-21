# Always-on PC

Fabs Bot running without a window on a Fedora 45 PC, from the packages `bun run package:linux` builds. Every run used its own port, data folder and desks.

| File | Shows |
|---|---|
| `0-start-at-boot.png` | Turning it on |
| `1-pair.png` | `--pair`, with the QR code and address hidden |
| `2-add-a-pc.png` | Pasting the link into a second copy of the app |
| `3-from-another-pc.png` | That app on the always-on PC: the bot says it runs in `fabs-bot.service` |
| `pairing.gif` | The four steps in order |
| `service.txt` | On, on again, two crashes, an update to another install, off |
| `cannot-start.txt` | A first `on` that fails, a service someone else made, a symlink, a config folder that can't be used, lingering that's refused or can't be read |
| `failed-update.txt` | An update that can't start, and a port that's taken: the old version runs again |
| `leftovers.txt` | Leftover draft and backup files, and lingering that can't be turned off again |
| `out-of-memory.txt` | One process in the service runs out of memory, before and after `OOMPolicy=continue` |
| `with-the-app.txt` | The app and the server on one PC, in both orders |
| `pair.txt` | A link that works once, the cases where `--pair` refuses, and an old HTTPS address that isn't offered |
| `bots.txt` | Claude and Codex turns under the service |
| `archive.txt` | The tar.gz, unpacked and run as a download |

The second copy of the app ran on the same PC with its own profile and reached the server over its Tailscale address, not over loopback.
