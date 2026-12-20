# Headless PC

Fabs Bot runs on a PC with no screen: `bun run service install` keeps it running as a systemd user service, and `bun run pair` prints a pairing link and QR code in the terminal, so the first device can pair without opening the app on that PC.

## Sub-features

- `pair-cli` `bun run pair` POSTs `/api/pairing-links` on `127.0.0.1:$FABS_PORT` (loopback is the owner) and prints a terminal QR code, the link, and `Works once, until <time>`. `--link` prints only the link (use `bun run --silent pair --link` to skip Bun's command echo). With no server it exits 1 with `Fabs Bot isn't answering on 127.0.0.1:<port>…`. Without Tailscale it prints the server's `Start Tailscale on this PC to pair a device.`
- `pair-cli-link` the printed link behaves like the one from This PC: from the tailnet, `/api/host` is 401 before, `/pair?code=…` is 302 with a `fabs_token` cookie, `/api/host` with the cookie is 200, and the same link again is 403.
- `startup-hint` the server log reads `↳ pair a device from This PC, or run \`bun run pair\` here`, plus `(nothing is paired yet)` while `devices.json` is empty. With `FABS_HOST` it prints the hint only while nothing is paired.
- `service` `bun run service install [--name <unit>] [--no-linger] [--print]` writes `~/.config/systemd/user/<unit>.service` (rebuild with `ExecStartPre=bun run build`, then `ExecStart=bun server/index.ts`, `Restart=on-failure`), enables and starts it, and turns on lingering unless `--no-linger`. It carries `PATH`, `FABS_*`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `ANTHROPIC_*`/`OPENAI_*` into the unit, minus anything matching `KEY|TOKEN|SECRET|PASSWORD` (listed as left out). `status`, `logs`, `restart`, `uninstall` act on the same unit.

## Driving it

Never install the default `fabs-bot` unit or use port 4800, `~/.fabs-bot` or `~/FabsBot`: that would start a second copy of the user's real instance.

- **Pair CLI.** `$C launch --tailnet`, then `FABS_PORT=<port> bun run pair > <scratch>/pair.txt`. Keep that raw file out of evidence: it holds the tailnet address and a live code. Redact the URL before saving output. Check the link with `curl` from the tailnet as in `pair-cli-link`.
- **Service.** With scratch dirs and a free port: `FABS_PORT=4890 FABS_HOST=127.0.0.1 FABS_DATA_DIR=<scratch>/svc-data FABS_WORK_ROOT=<scratch>/svc-work bun run service install --name fabs-bot-verify --no-linger`. Wait for `/api/host` on 4890 (the first start runs `vite build`). `systemctl --user is-active fabs-bot-verify` reads `active`. `kill -9` its `MainPID`: within ~10 s a new pid answers and `NRestarts=1`. `systemctl --user stop` ends cleanly. `bun run service uninstall --name fabs-bot-verify` removes the unit file. Run uninstall even after a failed drive.
- **Unit file.** `scripts/service.test.ts` covers env filtering and quoting. `bun run service install --print` shows the unit without changing anything.
