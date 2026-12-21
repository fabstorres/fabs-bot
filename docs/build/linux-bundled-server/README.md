# Linux package with its own server

`clean-build.txt` was recorded at `84196cd`, from a clean clone with empty Bun, Electron and electron-builder caches and no `node` on `PATH`. The runs use an AppImage built from `daea0c1` and the unpacked folder of the same build, which has the files the tar.gz has. That folder sat outside the checkout, with no `node_modules` above it. They ran on a Fedora 45 PC that has FUSE 3 and no libfuse2. Every launch used its own port, data, desks, profile and state folders, off-screen in `weston --backend=headless`, because this PC has no `kwin_wayland` for the harness's `desktop start`.

| file | what it proves |
|---|---|
| `clean-build.txt` | `bun run package:linux` makes the AppImage and the tar.gz from a clean clone |
| `standalone-appimage.txt` | the AppImage alone: the app starts the bundled server and opens This PC, a second launch adds nothing, `Close` stops the server and unmounts the AppImage |
| `standalone-tar-gz.txt` | the same for `fabs-bot` from the unpacked folder |
| `server-lifetime.txt` | kills, crashes, hangs, overlapping launches, other programs on the port, servers that were already running, log files left open, and `--headless`, on both packages |
| `data-folder.txt` | one server per data folder, also when several start at the same moment; an older server that hangs on the same port keeps its data; recovery always runs before the first answer; stopping ends the bots' processes; `bun run dev` still reloads |
| `shutdown.txt` | once the server starts to stop, no listener answers and no bot starts new work; Tailscale HTTPS still switches off and on. From source, before and after the fix |
| `bot-turn.txt` | a real Haiku 5.5 turn on the trimmed package: browser screen, shared page, shell and a routine; icons in a visual; every import resolves inside the package |
| `visual-icons.png` | a visual with icons, drawn in the packaged app's window |
| `appimage-this-pc.png` / `.aria.txt` | the packaged window on This PC (PC name masked) |
| `appimage-version-badge.png` / `.aria.txt` | the version badge in Settings → This PC |
| `server-cannot-start.png` / `.aria.txt` | the message when the server can't start (pairing field masked) |
| `another-profile.png` / `.aria.txt` | the message when another user or profile already runs Fabs Bot on this PC (pairing field masked) |

What the review of `59256fb` found, and the same case now:

| | `59256fb` | now |
|---|---|---|
| A second server on the same data, first one paused or on another port | changed a `streaming` message to `error` | exits 75, data unchanged |
| The launcher or app is killed | the server kept running, and `/` went from 200 to 503 | the server is gone in under a second |
| Two launches, then one is stopped | the other window lost its server | one app has the window and the server |
| Another program answers 200 `{"workRoot":"other"}` or 500 `{"error":"unpaired"}` | its page opened as This PC | "Fabs Bot isn't answering on this PC" |
| Another profile's server on the port | its bots opened as This PC | "Another user or profile is already running Fabs Bot on this PC" |

What the second review pass found on `655bf39`, and two more of the same kind found while fixing it. All three need a shutdown that takes a few seconds, for example because a bot's CLI ignores SIGTERM:

| | `655bf39` | now |
|---|---|---|
| The listener behind Tailscale HTTPS during a shutdown | answered a paired device for the whole 5 s | closes at once, with its WebSockets |
| Tailscale comes online during a shutdown | the 30-second retry opened a new listener | nothing opens |
| A routine, a queued turn or a message sent just before | started new CLIs, killed moments later | none start |

What the full review of `3e0449e` found, and the same case now. The older AppImage in these runs was built from `84196cd`, which has the same code for the cases it shows:

| | `3e0449e` | now |
|---|---|---|
| An older server hangs on the port, and the app opens on the same data | its `streaming` message became `error`; on alpha.12 data the tables changed too | data unchanged, and the app says Fabs Bot isn't answering |
| Icons in a visual | missing | drawn |
| Tailscale HTTPS turned on just before a stop, behind a slow change | opened its listener 0.7 s into the shutdown, and left the HTTPS address on after the server was gone | no listener, HTTPS address off |
| A turn or plugin check that waits for a plugin when the stop begins | started a CLI; the bot replied, or the check was saved as failed | no CLI, no reply, nothing saved, and the bot still gets the message after a restart |
| Server log files open in the app | 1, or 2 after a reopen during a slow quit | 0 |
| Another program answers 202 with this profile's work folder | opened as This PC | "Fabs Bot isn't answering on this PC" |

From the packaged app, a PC on the private network opens both ways: its bare address shows "Not paired yet", and a pairing link opens its bots and still does after a restart. The other PC was a second server on this machine, not a second computer.
