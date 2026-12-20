# Headless, always-on server

Verified on 2026-12-20 on Fedora (systemd user session), with `.claude/skills/verify-fabs-bot` run `headless` (`--tailnet`, isolated data) and a throwaway `fabs-bot-verify` unit on port 4890 with scratch data. The user's real instance and the default `fabs-bot` unit were never touched.

- `pair-output.txt`: `bun run pair` prints a 20-row terminal QR code (`pair-qr-example.txt` shows one for a made-up link), the link, and its expiry. Addresses and codes are redacted.
- `pair-link-check.txt`: the printed link, opened from the tailnet. `/api/host` is 401 before pairing, `/pair?code=…` is 302 with one `fabs_token` cookie, `/api/host` with that cookie is 200, and the same link again is 403.
- `pair-link-only.txt`, `pair-no-server.txt`: `--link` prints only the link. With no server it exits 1 with a hint to start one.
- `startup.txt`: the server log points at `bun run pair` and says nothing is paired yet.
- `unit-file.txt`, `service-install.txt`: the generated unit (PATH line left out here) and the install output.
- `service-check.txt`: `active` and `enabled`. `/api/host` answers with the scratch work root. The journal shows `vite build`, then the server. `bun run pair --link` works against the service. After `kill -9` of the server it comes back on a new pid (`NRestarts=1`). `service restart` works, `systemctl --user stop` is clean, and `service uninstall` removes the unit.
- `tests.txt`: `bun test`, including `scripts/service.test.ts`.
