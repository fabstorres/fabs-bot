# Apps section review fixes

Evidence for the fixes to the Apps section in Settings → Plugins. Everything was captured on an isolated loopback instance, with the verify harness's test sign-in server standing in for Google. No real Google, GitHub or Notion account was used. The Codex rows come from a throwaway Codex config.

Each PNG has an ARIA snapshot with the same name.

| File | What it shows |
|---|---|
| `connect-sign-in.gif` | Google Calendar: Connect → Save → Sign in → Approve in the new tab → Connected |
| `tab1-after-revoke.png` | A second tab revoked Google Calendar. This tab's card reads Needs sign-in |
| `tab1-after-remove.png` | The second tab then removed it. This tab's card offers Connect and the table row is gone, without reopening Settings |
| `unverified-added.png` | Google Drive saved with both credential paths blank reads Added, not Connected |
| `exact-match.png` | The Codex server `Gmail分析` leaves Gmail on Connect. Codex's `notion` reads Enabled with a Codex badge, not Connected. `unverified-added.png` shows `githubmetrics` leaving GitHub on Connect |
| `stale-confirmation.txt` | What an open tab shows while a server is renamed, moved or fails to refresh |
| `overlapping-changes.txt` | The second, third and fourth reviews' findings, before and after: an edit during a bot check, a slow or failed refresh, the chat card, refused headers, duplicate probes and a cancelled reconnect |
| `failed-load.png` | When the saved plugins can't load, cards read Checking… instead of offering Connect, and an alert offers Try again |
| `chat-check-failed.png` | When the chat's app card can't load its status, it reads Couldn't check and offers Try again. Gmail here is the harness's test server |
| `retired-bot.aria.txt` | GitHub drops from Connected to Added once the only bot with a ready check is deleted |
| `github-before-check.aria.txt`, `github-after-check.aria.txt` | GitHub on a test server with no sign-in reads Added, then Connected once a Haiku bot's check reported it ready |
| `plugins-light.png`, `plugins-dark.png`, `plugins-phone.png` | All states together (Connect, Added, Needs sign-in, Enabled with Codex, Connected) in light, dark and at 430px |
| `rail-plugins.png` | The Plugins icon is back on the collapsed rail. `rail-opens-plugins.aria.txt` shows it opens Settings / Plugins, and `expanded-footer.aria.txt` shows the footer's Connect apps button stays gone |
| `manage-link.png` | The chat's Connect dialog now points at Settings → Plugins, and the link opens Plugins |
| `tests.txt` | The test run |
