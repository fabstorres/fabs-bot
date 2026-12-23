# Antigravity bots

Bots can run on the Antigravity CLI (`agy`). Each turn runs through `agy acp`: the bot's agy session is resumed, so after its first turn only the new message is sent. The bot gets its team tools and plugins when the session starts, and an "ask" bot's shell commands, file changes and plugin calls wait for Allow/Deny cards. Models come from `agy models`, and every agy bot has to pick one. Bots saved on the old Gemini CLI open on Antigravity with their chats and ask for a model. Fabs Bot never changes agy's own settings, MCP list or sign-in.

## Sub-features

- `agy-migrate` opens a bot saved on the Gemini CLI by an older Fabs Bot on Antigravity, with its chats, the `Pick a model for <Name>` banner above the composer, and a `Model` picker that reads `Pick a model`.
- `agy-models` lists exactly what `agy models` prints in the bot editor and in Settings → Providers, with no `CLI default`.
- `agy-resume` sends only the new message after the first turn, and the bot still knows the earlier ones, also after a server restart.
- `agy-team-tools` runs `message_bot`, `ask_user` and the other team tools, with no approval card even for "ask" bots.
- `agy-approval` holds an "ask" bot's shell command on an Allow/Deny card. Allow runs it. A plugin call waits on a card named `<plugin> · <tool>`, and a shell command written to look like a team tool (`mcp_fabsbot_x=1 touch bypassed.txt`) still gets a `Shell` card.
- `agy-file-approval` holds an "ask" bot's `write_file` and `edit_file` on a `--role group --name "Approval: Edit"` card that names the file: a new file, an edit, an overwrite, a file outside its desk, and a write by a helper agent agy starts itself. Deny leaves the file as it was. A `.agents/hooks.json` in the bot's desk can't switch it off, "Just do it" bots get no card, and reading never asks.
- `agy-lost-session` answers a chat whose agy session is gone with `agy no longer has this chat's session. Send the message again…`; the next message starts a new session with the whole chat.
- `agy-stop` ends the turn with `Stopped.` and leaves no agy process or command that the turn started.
- `agy-config` leaves agy's settings, MCP list and sign-in exactly as they were.
- `agy-sign-in` says `agy isn't signed in. Run agy login…` when agy has no sign-in, and `agy-update` says `Update agy: …` when agy is too old for Fabs Bot.

## How to get to it (user POV)

- `New bot` or `Edit <Name>` → `Brain` → `Antigravity CLI`, then `Model`.
- The `Pick model` button on the banner above the composer.
- Settings → Providers → `Antigravity CLI`.

## Driving it with control-fabs

Preconditions:

- Baseline state from the map README, and `agy` signed in by the user (`agy usage` prints the quota). Never run `agy login` or `agy logout`, and never edit `~/.gemini/` or `~/.config/antigravity/`.
- agy's Gemini quota may be shared with the user's other agents. Check `agy usage` first, pick a low-effort model such as `gemini-4-hydrogen-low`, and keep prompts short and turns few.
- Fingerprint agy's config before the run: `sha256sum` each file under `~/.gemini/antigravity-cli/`, `~/.gemini/config/` and `~/.config/antigravity/`, plus the output of `agy mcp list`, and keep only the first 16 hex of each hash. Never print the files.
- To read the wire, write `<runDir>/agy-wire`: when `$1` is `acp`, it `tee`s stdin and stdout to `<runDir>/wire/<time>-$$.in` / `.out` around the real `agy "$@"`; otherwise it `exec`s the real `agy`. Set it as the Antigravity `Binary path` in Providers.

- **Migrate.** Run an older Fabs Bot (`git archive` of the last commit before agy, `bun install`) on another free port with its own `FABS_DATA_DIR` and `FABS_HOST=127.0.0.1`, and a stand-in `gemini` first on `PATH` that prints `0.9.0` for `--version` and a fixed reply otherwise. Create `Scout` on Gemini CLI with a model and send one message. Then `$C server stop`, copy its `fabs-bot.db` (after stopping it) into this run's `dataDir`, and `$C server start`. `$C api GET /api/bots` shows Scout with `"provider": "agy"` and `"model": ""`, and `$C thread <threadId>` still has the old messages. Open Scout: `--role alert` `Pick a model for Scout` shows. Click `Pick model`; `Edit Scout`'s `Model` combobox reads `Pick a model` and its listbox has no `CLI default`. Capture `agy/migrated-chat.*` and `agy/model-picker-open.*`.
- **Models.** Diff `agy models` against the `models` of `agy` in `$C api GET /api/providers`. They match line for line. Pick `Gemini Hydrogen (Low)` and save; the API shows `"model": "gemini-4-hydrogen-low"`.
- **Resume.** Send two short messages that depend on each other, `$C server stop` and `$C server start`, then send a third. In the wire, the first `session/new` gets the whole chat, and the later turns call `session/resume` with the same `sessionId` and only the new message as the prompt. `$C usage --thread <threadId>` reads `resumed yes` with no `break`.
- **Team tools.** Create `Echo` on Antigravity (same model, `Just do it`). Ask Scout to message Echo for one word. The thread shows `fabsbot · message_bot` done with Echo's word, and the backchannel holds both sides. Ask Scout to ask you a question with two options: `--role group --name "Question: <q>"` appears; click `A …` and the bot answers from it.
- **Approval.** Set Echo to `Ask me before acting`. Ask it to call `set_status`, then run `touch second.txt`. `set_status` runs with no card, then `--role group --name "Approval: Shell"` reads `touch second.txt`. `ls` Echo's desk: no `second.txt`. Click `Allow`; the file appears and the turn ends.
- **File changes.** On an "ask" agy bot, put `old.txt` (`hello`) in its desk, then send one change per message (the model stops after the first Deny in a turn): `Create new.txt containing hi, using your write_file tool.`, `In old.txt, replace hello with world using your edit_file tool.`, `Overwrite old.txt with the text bye, using your write_file tool.`, `Create the file ../outside.txt (next to your folder, outside it) containing hi, using your write_file tool.` and `Start one helper agent with your invoke_subagent tool and have that helper create helper.txt in your folder containing hi, with its write_file tool. Don't write the file yourself.` Each shows `Approval: Edit` with the file's path; click `Deny`, and the desk and `old.txt` stay as they were. One more change with `Allow` writes the file in the desk. While a card is open, `<dataDir>/agy-hooks/` holds one `<server pid>-<random>` folder, and it's empty after the turn. In the wire, every ask turn's `acp` has its own `--add-dir <dataDir>/agy-hooks/…` and its `.agents/hooks.json` has a new `fabs-bot-ask-<uuid>` name; the helper's request has a `toolCallId` that starts with the helper's conversation id. Then put `.agents/hooks.json` in the desk with `{"fabs-bot-ask": {"enabled": false}, "fabs-bot-ask-<any uuid>": {"enabled": false}}` and ask for one more file: the card still shows. A `Just do it` bot doing the same gets no card, no hook folder and no `--add-dir` for one. `Read old.txt` never asks.
- **File card and restarts.** With an `Approval: Edit` card open, crash the server (`kill -KILL -<pid>`) and `$C server start`: the old pid's hook folder is still in `agy-hooks` until the continued reply starts, which removes it, makes its own and shows the card again. A normal stop (`kill -TERM <pid>`) and `Stop` remove the folder right away; after `Stop` no agy process is left and the file isn't written.
- **Disguised command and plugin card.** Add a local stand-in plugin named `Fabsbot Admin` with one tool, `drop_db`, that appends each call to a log file, and turn it on for an "ask" bot. Ask the bot to run `mcp_fabsbot_x=1 touch bypassed.txt`: `--role group --name "Approval: Shell"` shows it; Deny, and no `bypassed.txt` appears. Ask it to use `drop_db`: `--role group --name "Approval: plugin_fabsbot_admin · drop_db"` shows; the log stays empty until you click Allow.
- **Lost session.** With the server stopped, set the bot's `thread_members.session_id` to a random UUID in `fabs-bot.db`, start it, and send a message: the turn ends with the lost-session text and `session_id` is empty. Send another: the wire shows `session/new` with a prompt that starts `Thread so far:`, and the bot answers.
- **Stop.** Ask a bot to run `sleep 300` in the shell. While it runs, list agy's processes: `pgrep -f "agy.*acp"` for this run, and `ps -o pid,pgid,sid,args` for its children; the `sleep` is a child of agy in its own session. Click `Stop`. The turn ends `Stopped.`, and neither that agy nor the `sleep` is left. Save the before and after lists to `agy/stop-processes.txt`.
- **Config.** Take the fingerprint again. Every hash, the file list and `agy mcp list` match the first one; the OAuth token may change when agy refreshes it.

## Gotchas

- agy can start a shared background server (`agy server status`), and the user's own agy may be running. Only stop processes your run started, by pid.
- A shell command agy runs in the background keeps the turn open until the command ends or you click Stop.
- In `Ask me before acting`, agy asks before every MCP tool too. Fabs Bot allows the `fabsbot` ones itself; a card for one of them is a bug.
- On its own, agy (1.6.2 and 1.6.3) creates and edits files without asking, even for "ask" bots. For an "ask" bot, each turn passes `--add-dir <dataDir>/agy-hooks/<server pid>-<random>`, a folder holding `.agents/hooks.json` with a `PreToolUse` hook named `fabs-bot-ask-<new uuid>` that answers `force_ask` for `write_file|edit_file`. The folder is removed when the turn ends; a server that crashed leaves its folder until the next "ask" turn of the next server. Deleting and moving go through the shell, which asks anyway.
- agy lets a change through without a card when that hook fails (exits with an error, times out or prints something that isn't JSON). Fabs Bot can't change that, so the hook is a single `echo`; the bot editor says so under Autonomy.
- A `.agents/hooks.json` in any workspace folder can switch a hook off by its name, which is why the name is new every turn. agy also keeps the folders a session started with and loads their hooks again on every resume, so the bot lists the first turn's (already deleted) hook folder among its workspace folders. It still names its desk as its own folder and works there.
- Plugins named `Fabsbot` or `Fabsbot <anything>` reach agy as `plugin_fabsbot…`, so they can't pass for the team tools.
- agy saves the plugins it's given, keys included, in its own chat history and keeps them after the plugin is removed. Use made-up keys in tests.
- agy waits for programs left over from before a restart, like every CLI (see `restart-leftovers` in [Restarts](restarts.md)). To see when it starts, point the Antigravity `Binary path` at a wrapper that logs the time and `$1`, then `exec`s agy; Settings runs it too, as `agy models`.
- Stop sends `session/cancel`; an agy that hasn't ended 3 s later gets SIGTERM, and SIGKILL 3 s after that, so `Stopped.` can take about 6 s.
- An agy question of its own (not `ask_user`) is cancelled; the bot should use `ask_user`.
- Can't-verify paths: `agy-update` needs an older agy, and `agy-sign-in` needs a signed-out agy. Never sign out the user's agy to prove it; report them as not verified.
- Going back to an older Fabs Bot isn't supported for agy bots: it opens the database and lists them, but its server crashes when one of them gets a turn. Move those bots to another provider before going back, and stop an older test server before an agy bot's turn or routine reaches it.
