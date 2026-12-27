# Cursor bots

Bots can run on Cursor, with a Cursor or Grok subscription. There's no CLI to install: users sign in under Settings → Providers → Cursor, then pick Cursor as a bot's Brain and one of the models their plan has. Cursor bots stream their replies, remember the chat, use the team tools and plugins, and ask with Allow/Deny cards when they're set to "Ask me before acting".

## Sub-features

- `cursor-sign-in` opens a sign-in page from the `Account` row and switches to `Signed in as …` by itself once it's done, also in other open tabs.
- `cursor-sign-in-cancel` goes back to `Not signed in.` and leaves nothing running. A sign-in that dies says it didn't finish.
- `cursor-sign-out` forgets the account. A bot that gets a message then answers that Cursor isn't signed in and where to do it.
- `cursor-models` lists the plan's models in the bot editor and as the default model, with no `CLI default`.
- `cursor-turn` answers with live text and tool steps, and remembers the chat, also after a restart.
- `cursor-team-tools` uses `set_status`, `message_bot`, `share_file` and the rest, without cards.
- `cursor-long-wait` waits for a teammate that takes over two minutes, and sends the message only once.
- `cursor-approvals` shows a card for every command, delete and plugin tool of an "ask" bot. New files and edits go through commands, so they ask too.
- `cursor-stop` ends the turn and the command it was running.
- `cursor-errors` says what to do when the model isn't in the plan or the account is signed out.

## How to get to it (user POV)

- Sidebar `Settings` → `Providers` → `Cursor` → `Sign in`.
- A bot's desk → `Settings` tab → `Edit <Bot>` → `Brain` → `Cursor`, then `Model`.

## Driving it with control-fabs

Preconditions:

- Baseline state from the map README.
- A Cursor account the user signs in with. The sign-in page needs a person, so ask them to open it. The key lands in `<dataDir>/cursor/key.json`. To reuse it in another run, copy that file to the same place with mode `0600`, and click `Refresh`.
- Before any screenshot or snapshot of the `Account` row, replace `email` in that file with a stand-in and click `Refresh`.

- **Sign in.** Open Settings → Providers and select Cursor. The row reads `Not signed in`. Click `--role button --name "Sign in" --exact`, then wait for `--role link --name "Open sign-in page"`. Once the user is done, `--role button --name "Sign out"` appears without a reload.
- **Cancel.** Start again and click `Cancel`. The `Sign in` button is back and `pgrep -f cursor-worker.ts` prints nothing.
- **Pick a model.** In `Edit Engineer`, click `--role radio --name "Cursor"`, open `--role combobox --name "Model"`, pick one and save. `$C api GET /api/bots` shows `"provider": "cursor"` and the model.
- **Turn.** Ask the bot to set its status, create a file in its desk and share it. `$C wait <T> --for idle` passes, and `$C thread <T>` shows `set_status` and `share_file` done, and the file.
- **Memory.** Give it a code word, run `$C server stop` and `$C server start`, and ask for the word.
- **Long wait.** Ask it to have `Design` run `sleep 150` and answer with one word. The word comes back, and the `Engineer ↔ Design` backchannel holds exactly one request.
- **Approvals.** On a bot with `Ask me before acting`, ask for a command, then for a new file. Each shows `--role group --name "Approval: Shell"`. `Allow` runs it. `Deny` leaves it undone and the bot says so.
- **Plugin.** Add an HTTP plugin, attach it to that bot and ask it to use one of its tools. The card names the plugin. Repeat with a plugin called `fabsbot`: it shows as `plugin_fabsbot` and still asks.
- **Stop.** Ask for `sleep 300`, click `Stop`, and check that `pgrep -f "^sleep 300"` is empty within a few seconds.
- **Signed out.** Sign out and send a message. The reply points to Settings → Providers → Cursor.
- **Rejected sign-in.** Without a real sign-in, write a made-up `apiKey` with a future `apiKeyExpiresAtMs` to `<dataDir>/cursor/key.json` and open Settings → Providers → Cursor. The row reads `Not signed in.` and `Cursor no longer accepts this sign-in. Sign in again.`
- **Open editor.** With `Edit Engineer` open, sign in and out through `$C api POST` and `DELETE /api/providers/cursor/sign-in`. The `Cursor` option turns on and off without a reload.
- **Proof.** Capture `cursor/*.aria.txt` plus `.png` for each step at 1440x900, and the `Account` row at 430x932.

## Gotchas

- The sign-in link carries a one-time code. Redact it from any `.aria.txt` you share.
- Turns count against the user's plan. `composer-2.5` is the cheapest model.
- Denying one command doesn't stop the bot from reading the file another way. Reads never ask.
- `~/.local/bin/agent` may be another company's CLI. Nothing here uses it, so don't run it to check a Cursor sign-in.
