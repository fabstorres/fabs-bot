# Revert headless scripts: verification

Isolated instance on main with #173 reverted, bound to loopback and the tailnet. The PC name and address are masked.

- `startup.txt`: server startup log. Back to `↳ pair a device from This PC`, with no `bun run pair` hint.
- `sidebar.png` + `sidebar.aria.txt`: sidebar with the seeded bots.
- `plugins-apps.png` + `plugins-apps.aria.txt`: Settings → Plugins still opens on the Apps section from #172.
- `this-pc-version.png` + `this-pc-version.aria.txt`: Settings → This PC shows the `v0.1.0-alpha.13` badge from #174.
- `tests.txt`: `TMPDIR=/tmp bun test` summary.
