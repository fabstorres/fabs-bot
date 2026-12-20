# Apps section in Settings → Plugins

Verified on 2026-12-20 with `.claude/skills/verify-fabs-bot`, run `apps-section` (isolated loopback instance, scratch database).

- `sidebar.*`: the sidebar footer holds only the PC menu and Settings. No `Connect apps` button.
- `plugins-light.*`: Plugins opens on **Apps**, six logo tiles each with `Connect <Name>`, then **MCP servers** with search, filter and `Add server`.
- `browser-tile.aria.txt`: `Connect Browser` → `Add Browser` → `Save`: the tile reads `Connected` and a `Browser Local Added` row appears.
- `plugins-needs-sign-in-light.png` + `apps-needs-sign-in.aria.txt`: a Google Calendar (gcal preset) pointed at the harness's test OAuth server reads `Needs sign-in` with `Sign in to Google Calendar`.
- `gcal-signed-in.aria.txt` + `plugins-all-states-light.png`: `Sign in` from the tile → approve → the tile reads `Connected` and the row `Signed in`.
- `plugins-dark.*`, `plugins-phone-dark.*`: dark mode and 430px phone. No horizontal scroll (page 430/430, table 364/364).
- `connect-dialog.*`, `connect-dialog-link.aria.txt`, `connect-thread.txt`: a real Haiku turn (`request_connector`) posts a Notion card. `Connect to Notion` now links to `Apps`, which opens Settings / Plugins.
- `tests.txt`: `bun test`.
