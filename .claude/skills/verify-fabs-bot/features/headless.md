# Always-on PC

On Linux, the installed Fabs Bot can run without a window. `fabs-bot --headless` runs it in the terminal until `Ctrl+C`. `fabs-bot --start-at-boot on` keeps it running as a systemd user service, also after a restart, a logout or a crash, and `off` undoes that. `fabs-bot --pair` prints a QR code and a one-time link, so another PC or a phone can use this PC's bots. The app and the always-on server share one server on the same PC.

## Sub-features

- `headless-run` runs the package's own server with no display and no Electron, logs to the terminal, and stops cleanly on `Ctrl+C`, SIGTERM or a closed terminal. When the data is already in use it says so and exits 75.
- `headless-boot-on` writes `~/.config/systemd/user/fabs-bot.service` (mode 0600), turns on lingering if it was off, and says it's running only once `/api/host` answers. Running it again moves the service to the program you ran it from.
- `headless-boot-fail` exits 1 and says why when `on` doesn't work, and puts everything back: a first `on` leaves no unit and lingering as it was, a failed update starts the old version again.
- `headless-boot-off` stops the server and removes only what `on` made. Lingering that was already on stays on.
- `headless-foreign-unit` leaves a `fabs-bot.service` that Fabs Bot didn't make untouched, for `on` and `off`. Only a regular file with `[X-Fabs-Bot]` on its own line counts as made by Fabs Bot, and it must be the one systemd has loaded.
- `headless-recover` starts the server again about 5 seconds after it dies. The service's main process is `fabs-bot --always-on`, a small loop that stays alive when the server doesn't, so the AppImage stays mounted. Nobody runs `--always-on` by hand, and `--help` doesn't list it.
- `headless-out-of-memory` loses only the process that ran out of memory. The server and the other bots keep running.
- `headless-pair` prints a link that works once, and refuses with a next step when no server runs, Tailscale isn't running, or the server only listens on this PC.
- `headless-with-app` keeps one server: the app uses the always-on one and leaves it running; when the app was first, the always-on one logs one line, waits and takes over once the app quits.
- `headless-no-display` prints the options instead of opening a window when there's no display.

## How to get to it (user POV)

- In a terminal or over SSH, run the AppImage, or `fabs-bot` in the unpacked `.tar.gz`, with `--headless`, `--start-at-boot on`, `--start-at-boot off` or `--pair`.
- On another PC, choose `Manage PCs…` and paste the link under `Add a PC`. On a phone, scan the QR code.

## Driving it with control-fabs

Preconditions:

- `control-fabs` doesn't drive this. It starts its own server from source, which would hide a package that has none. Build with `bun run package:linux` and copy both packages to a scratch folder whose path has a space and a `%`.
- Set `FABS_PORT` (check that it and the next port are free), `FABS_DATA_DIR`, `FABS_WORK_ROOT` and `XDG_STATE_HOME` to scratch values for every command, and start from `env -i` with only `HOME`, `USER`, `PATH`, `XDG_RUNTIME_DIR` and `DBUS_SESSION_BUS_ADDRESS`, like an SSH login. `P` below is one of the two programs, run that way.
- `systemctl --user cat fabs-bot.service` finds nothing. The unit name is fixed, so if the user has it turned on, stop: only run the recipes that don't use `--start-at-boot`.
- Note `loginctl show-user $USER -p Linger` first. It must be the same at the end.

- **Run.** `P --headless`: `/api/host` answers, `pgrep -af server/index.ts` shows the package's own `usr/bin/bun`, and there's no `fabs-bot-app` process. Send SIGINT, and SIGTERM in a second run: exit 0, the port is closed, and `mount | grep .mount_` lists nothing new.
- **Turn on.** With fake `ANTHROPIC_API_KEY` and `ANTHROPIC_CUSTOM_HEADERS` in the calling shell, `P --start-at-boot on` exits 0 and `/api/host` answers right after. The unit has mode 600, none of the fake values, and an `ExecStart` that names the AppImage file, never `/tmp/.mount_…`. Run it again from the other package: the server's pid and `ExecStart` change.
- **Recover.** `kill -9` the server: a new one answers within about 7 seconds, `systemctl --user show -p NRestarts fabs-bot` is still 0 and there's no dead mount. `kill -9` the unit's main process: systemd starts it again, `NRestarts` is 1, the old server is gone first, and this one does leave a dead mount (see Gotchas). Do the first one again during a bot turn: the bot's CLI and what it started are gone within a few seconds.
- **Out of memory.** Cap only the test service: `systemctl --user set-property --runtime fabs-bot.service MemoryMax=768M MemorySwapMax=0`. Never run this uncapped. Start a script that writes its own pid to the service's `cgroup.procs`, checks that `memory.max` there is the cap, then allocates until it's killed. The server's pid and `NRestarts` don't change and `/api/host` keeps answering. Remove the two `50-Memory*.conf` files from `$XDG_RUNTIME_DIR/systemd/user.control/fabs-bot.service.d/` afterwards, since `off` leaves them.
- **Bots.** To match a boot with nobody logged in, add a drop-in under `$XDG_RUNTIME_DIR/systemd/user/fabs-bot.service.d/` with `UnsetEnvironment=DISPLAY SHELL XDG_CURRENT_DESKTOP` and `Environment=PATH=/usr/local/bin:/usr/bin`, then run `systemctl --user daemon-reload` and restart the unit. Remove the drop-in and its folder and reload again afterwards: `off` leaves them, and they would apply to the user's own service. `/api/providers` still lists the CLIs from `~/.local/bin`. Set every Claude bot to `claude-haiku-5-5`, then run a turn that prints `/proc/self/cgroup` and shares a file: it names `fabs-bot.service`.
- **Pair.** `P --pair > link.txt`. From the link's own address: `/api/bots` is 401, opening the link is 302 with a cookie, `/api/bots` with that cookie is 200, and the link again is 403. Then paste a fresh one into a second Fabs Bot app with its own port and profile. Refusals: run it with no server, with a server started with `FABS_HOST=127.0.0.1`, and with a server whose `tailscale` on `PATH` is a script that reports `"BackendState": "Stopped"`. Each exits 1 with a next step and no link. With a stand-in `tailscale` whose `serve status --json` still maps 8443 to `FABS_PORT + 1` while HTTPS is off in Fabs Bot, the link uses `http://`.
- **With the app.** Launch the app as in [Desktop app](./desktop-app.md), with the same `FABS_PORT`. Headless first: the app opens, there's one server, and it survives the app's `Close`. App first: `P --headless` says Fabs Bot is already running and exits 75. `P --start-at-boot on` exits 0 and says it takes over when you quit the app; there's still one server, the journal gains one line while it waits, and a new server answers right after `Close`.
- **Failed update.** With the service on, run `on` from a copy of the unpacked folder whose `server/index.ts` only throws: it exits 1 after about 20 seconds and says the old one is running again. `/api/host` answers and the unit's checksum is unchanged.
- **Refuse.** Put a unit of your own at `~/.config/systemd/user/fabs-bot.service`, with `[X-Fabs-Bot]` in a comment, and start it. `on` and `off` exit 1, its checksum doesn't change and it keeps running. Do the same with a symlink. Remove it. Put a plain file at `default.target.wants/fabs-bot.service`: `on` exits 1 and says it couldn't start at boot. Remove that too. Hold the port with `python3 -m http.server --bind 127.0.0.1`, then with a second Fabs Bot that has its own `FABS_DATA_DIR` and `FABS_WORK_ROOT`: `on` exits 1 after about 20 seconds, shows `Is port … in use?` and leaves no unit behind, and the other one still answers.
- **Turn off.** `P --start-at-boot off` exits 0. No unit, no link in `default.target.wants`, no process, no mount and no listener are left.
- **Proof.** The terminal output of each step, a screenshot of the second app on the paired PC, and `$C privacy-check`. Hide the QR code, not only the link: it holds the same code.

## Gotchas

- Never turn lingering off to test it: it can stop everything else the user runs. Put a stand-in `loginctl` first on `PATH` that only records its calls. When it refuses, `on` exits 1, writes no unit and prints the `sudo loginctl enable-linger` command to run.
- Kill the launcher you started by its own pid. Started through a shell function, `$!` is a wrapper, and the server stays up and answers the next test.
- `kill -9` on the main process of an AppImage service leaves one dead `/tmp/.mount_…`, because systemd kills the mount's helper too. Remove it with `fusermount3 -uz`. A normal stop, a server crash and a failed start must not leave any. That depends on `KillMode=mixed` and `ExecStopPost=sleep 1` in the unit: without the first the server loses its files while it stops, without the second every stop leaves a dead mount.
- `systemctl --user show -p DropInPaths fabs-bot` lists settings that other runs left for the same unit name. They apply to yours too, and `off` doesn't remove them.
- `systemctl --user` needs `XDG_RUNTIME_DIR` and `DBUS_SESSION_BUS_ADDRESS`. A shell from `su` or `sudo` has neither.
- Use a separate `FABS_DATA_DIR` for anything with a stand-in `tailscale`. The service doesn't get your stand-in, so a data folder where HTTPS was turned on makes it run the real `tailscale serve`.
- `--pair` checks this PC's own Tailscale address. It can't see a firewall that blocks the other PC.
