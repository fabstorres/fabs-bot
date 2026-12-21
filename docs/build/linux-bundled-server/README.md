# Linux package with its own server

Built from a clean clone with empty Bun, Electron and electron-builder caches and no `node` on `PATH`, then launched alone on a Fedora 45 PC that has FUSE 3 and no libfuse2. Every launch used its own port, data, desks, profile and state folders, and ran off-screen in `weston --backend=headless`, because this PC has no `kwin_wayland` for the harness's `desktop start`. No other Fabs Bot server ran on that port.

| file | what it proves |
|---|---|
| `clean-build.txt` | `bun run package:linux` makes the AppImage and the tar.gz from a clean clone; no earlier build or package involved |
| `standalone-appimage.txt` | the AppImage alone starts its own server (the bundled `usr/bin/bun`), which answers `/api/host` with 0.1.0-alpha.13; the window opens This PC; a second launch exits and leaves one server; `Close` stops the server and unmounts the AppImage; with an unwritable data dir the app still opens and says so |
| `standalone-tar-gz.txt` | the same for `fabs-bot` from the unpacked tar.gz |
| `server-environment.txt` | the server and its bots inherit nothing that points into the AppImage except the bundled Bun folder on `PATH`; values the user set stay; Electron's environment is unchanged |
| `edge-cases.txt` | launches that overlap, a server that dies or hangs, an install path with a space and an accent, another program on the port, and more |
| `appimage-this-pc.png` / `.aria.txt` | the packaged window on This PC (PC name masked) |
| `appimage-version-badge.png` / `.aria.txt` | the version badge in Settings → This PC |
| `server-cannot-start.png` / `.aria.txt` | what an installed user sees when the server can't start (pairing field masked) |

With `dist/web` removed from the unpacked tar.gz, its server answers `/` with 503 and "This Fabs Bot install is missing its web app. Reinstall Fabs Bot, then open it again."

Also checked on earlier builds from this branch, in code that hasn't changed since:

- Under Xwayland the window's `WM_CLASS` is `fabs-bot, fabs-bot` with a 512×512 icon, matching `StartupWMClass` in the desktop file.
- From the packaged app, a PC on the private network opens both ways: its bare address shows "Not paired yet", and a pairing link opens its bots and still does after a restart. The other PC was a second server on this machine, not a second computer.
