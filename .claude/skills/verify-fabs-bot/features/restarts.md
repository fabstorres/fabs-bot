# Restarts

When Fabs Bot stops or crashes, the bots pick their unfinished work back up when it starts again. A reply that was cut off shows `Interrupted when Fabs Bot restarted.` and continues in a new bubble right under it, after the bot checks what it had already done. Messages, routines and bot-to-bot requests that were still waiting run once. Stopped work stays stopped. A reply that keeps crashing the server is given up after three crashes with a note in the chat; normal stops don't count.

## Sub-features

- `restart-waiting` answers a message that was sent but not yet started when the server went down.
- `restart-cut-off` continues a reply that was cut off mid-turn. The bot is told it was interrupted and checks before repeating a step.
- `restart-held-steps` keeps the tool steps of a cut-off reply that could still end in `[quiet]` (routines) or `[pass]` (group chats). They never show while it runs, even after a reload. After the restart the interrupted bubble has them, with the running step failed, one bubble per try. If the continued reply goes quiet or passes, those bubbles go too.
- `restart-finished` keeps a reply that finished just before a normal stop as finished, with no second reply.
- `restart-routine` runs a routine that was waiting behind another reply once, under its existing `⏰ Scheduled run` line, without moving its last run time.
- `restart-stopped` never continues work stopped with `Stop`, even when the server goes down right after.
- `restart-give-up` posts `Gave up on <Bot>'s reply after Fabs Bot stopped during it 3 times. Send a message to try again.` instead of a fourth try, and the server stays up.
- `restart-normal-stops` keeps going after any number of normal stops; only crashes count toward the three tries.
- `restart-bot-to-bot` continues both the helper's reply in the backchannel and the asking bot's reply, and the asking bot reads the helper's answer instead of asking again, even after a second restart.
- `restart-helper-ended` tells the asking bot when its helper was given up on, stopped or deleted, so it reports that instead of asking again.
- `restart-round` goes on to the next bot in a group round when the server stops right after one bot finishes, or after one is given up on.
- `restart-startup` runs a routine started the moment the server answers once, even while the Tailscale check is slow.
- `restart-deleted` drops waiting work when its chat or bot is deleted.
- `restart-leftovers` stops what the bots started before the stop or crash (their CLIs, the commands they ran, and programs those started in their own process group) before any turn continues. Programs started anywhere else keep running, including CLIs in the user's own terminal and the bots of a Fabs Bot on another data folder.

## How to get to it (user POV)

- Quit the desktop app, restart the always-on service, or reboot the PC while a bot is replying or a message is waiting.
- The server process crashes or is killed while a bot is replying.

## Driving it with control-fabs

Preconditions:

- Baseline state from the map README. A normal stop (`SIGTERM`) goes to the server process only: `kill -TERM <pid>` with the `pid` from the run's `state.json`, then `$C server start`. A crash is `kill -KILL -<pid>` (the whole group, so the bot CLIs die too), then `$C server start`.
- For `restart-give-up`: a bot whose desk folder (`$C paths` → `workRoot/<bot-slug>/`) holds `.claude/settings.json` with a `SessionStart` command hook that sends `SIGKILL` to the run's server. Remove it when done.

- **Waiting message.** Send `Reply with just: hello` in `Thread with Chief` and stop or crash the server within half a second. After `$C server start`, `$C thread <id>` shows one `hello` reply.
- **Cut off after a tool step.** Send ``Run these as two separate bash tool calls, one after the other: first `echo one >> steps.txt`, then `sleep 30`. After both, reply with the output of `wc -l < steps.txt`.`` Once `$C thread <id>` shows the `sleep 30` step, stop or crash the server and start it. The thread shows the interrupted bubble, then a reply that says the echo already ran and ends with `1`. `steps.txt` on disk has one line.
- **Finished before a stop.** Send `Reply with exactly the word FINISHED and nothing else.` and send `SIGTERM` to the server about 100 ms after `FINISHED` first appears. After `$C server start`, the reply is `done`, not `error`, and no second reply follows.
- **Routine behind a reply.** Give Chief a routine, then send a `sleep 30` request and press `Run <name> now` while it runs. Stop or crash the server and start it. The cut-off reply continues first, then the routine runs once, and its last run time in `$C api GET /api/routines` hasn't changed.
- **Held-back steps.** Give Chief a routine that uses `message_bot` to have Design run `sleep 41` and reply `done`, then reports it, and press `Run <name> now`. While Design sleeps, reload: Chief's chat has no `Exchange with Design`, and `$C api GET /api/threads/<id>/messages` (also with `?limit=10`) gives Chief's streaming bubble `"parts": []`. Crash the server and start it: `$C thread <id>` shows `[tool fabsbot · message_bot error …]` on the interrupted bubble, and the chat shows `Messaged Design` above it. A routine that runs `sleep 45` and replies `[quiet]`, cut off by a crash and then a normal stop, shows one interrupted bubble per try, each with its own `sleep 45` step, and none of them stay once it goes quiet. A group chat turn that could `[pass]` (no @mention) keeps its steps the same way.
- **Stopped.** Send a `sleep 30` request, click `--role button --name "Stop"`, then stop or crash the server and start it. No reply follows the stopped bubble.
- **Crash loop.** Send `Reply with just: hi` to the hooked bot and run `$C server start` each time the server dies. The fourth start posts the give-up note, and `$C doctor` still shows the server running.
- **Normal stops.** Send ``Run `sleep 30` with bash, then reply "slept". If you are told your last turn was cut off, run `sleep 30` again anyway before you reply.`` and send `SIGTERM` to the server three times during the sleep, starting it after each. The fourth start ends with `slept`, not the give-up note.
- **Helper given up.** Ask Chief to use `message_bot` to have the hooked bot reply `hi`, then to say what happened. Start the server after each of the three crashes. The backchannel ends with the give-up note, and Chief reports that it didn't finish without calling `message_bot` again.
- **Helper deleted.** Ask Chief to use `message_bot` to have a throwaway bot run `sleep 137` with bash in the foreground, then reply `stamped`. Once that `sleep` runs (find it by the run's `FABS_DATA_DIR`), send `SIGTERM` to the server and start it. When the throwaway's continued reply runs `sleep 137` again, delete the throwaway with `$C api DELETE /api/bots/<id>`. That `sleep` is gone within a few seconds, and Chief continues, says the throwaway didn't answer, and doesn't call `message_bot` again. Deleting before the restart stops the throwaway at once and Chief's `message_bot` returns the note right away, so nothing is left to continue.
- **Bot to bot.** Ask Chief to use `message_bot` to have a teammate run `echo hi >> handoff.txt`, then `sleep 30`, then reply `logged`. While the teammate sleeps, stop or crash the server and start it. The backchannel `Chief ↔ <Bot>` shows one interrupted bubble and one `logged`; Chief's chat ends with a reply quoting `logged`; `handoff.txt` has one line.
- **Second restart.** In the bot-to-bot case, crash the server while the teammate sleeps, start it, then stop it again while Chief is busy after the teammate answered (ask Chief to run `sleep 30` after it hears back). After the last start Chief still quotes `logged` and `handoff.txt` has one line.
- **Group round.** In a group chat with Chief and Design, send `Roll call: each of you, reply with just the word READY and your name.` and send `SIGTERM` to the server about 100 ms after the first `READY` appears. After `$C server start` the second bot answers, and no `Nobody took this one` note follows.
- **Startup.** Put a stand-in `tailscale` that sleeps 3 seconds and exits 1 first on the server's `PATH`, give a bot a routine that runs `sleep 8` and replies `pong`, and start the server. Press `Run <name> now` as soon as `/api/bots` answers. The chat gets one `pong`.
- **Leftover programs.** Send ``Run these as two separate bash tool calls, one after the other. First: `setsid sleep 921 > /dev/null 2>&1 < /dev/null &`. Second: `echo one >> steps.txt; sleep 100`. After both, reply with the output of `wc -l < steps.txt`.`` Once `sleep 100` runs, send `SIGKILL` to the server pid alone: the CLI, its shell, both sleeps keep running. Every one of them has `FABS_BOT_RUN=<data folder hash>.<run id>` in `/proc/<pid>/environ`. After `$C server start`, `server.log` says `stopping 4 programs the bots left running before this start`, none of them is left about 4 s later, and only then does the continued reply's CLI start. Meanwhile a `sleep` started from your own shell and a turn on a second instance (its own `FABS_VERIFY_HOME` and port) keep running.
- **Stopped while waiting.** Repeat the crash with `setsid bash -c 'trap "" TERM; sleep 941' > /dev/null 2>&1 < /dev/null &` as the first command, so one leftover ignores `SIGTERM` and CLIs wait about 6 s for it. Stop the continued reply (`POST /api/threads/<id>/stop`) as soon as its bubble streams. It ends as `Stopped.` and no CLI starts for it; a new message to another chat in that wait steers it the same way. A normal stop in that wait (`SIGTERM` to the server as soon as it answers) ends the server within a second; the saved turn's `tries` is back where it was, no empty bubble is left, and the next start continues the reply once.
- **Deleted.** Send a `sleep 30` request to a throwaway bot and a second message while it runs. Delete the bot with `$C api DELETE /api/bots/<id>` (or delete the chat), crash the server and start it. No reply is added anywhere, and `$C thread <id>` of a kept chat ends where it was.

## Gotchas

- `$C server stop` sends `SIGTERM` to the whole process group, so the bot CLIs and the server stop at the same moment. Use it for the user's Ctrl+C case only; the desktop app and the always-on service stop the server alone.
- `$C wait --for idle` exits 1 when the interrupted bubble comes before the continued reply, because that bubble is an error. Read `$C thread <id>` instead.
- Claude test bots refuse to run a script that kills the server. Use the `SessionStart` hook for the crash loop, not a prompt.
- The crash loop and the helper given up need a real crash (`SIGKILL`): a `SIGTERM` to the server is a normal stop and doesn't count.
- A reply that could still be `[quiet]` or `[pass]` is held back while it runs, so the chat and `$C thread` show it empty until the server restarts. Its steps sit only in the `held` column of its `saved_turns` row: read them with a read-only sqlite query on `<runDir>/data/fabs-bot.db`.
- A bash step's `sleep` outlives a crash of the server's process group until the next start stops it as a leftover, so right after `$C server start` the first try's `sleep` can still be there. When you wait for a second try's step, skip the first `sleep` process id.
- Match only bot lines when waiting for a step: the user's own message contains the same command text.
- Find a run's processes by its `FABS_DATA_DIR` in `/proc/<pid>/environ`, never by name or `pgrep -f`. Chromium writes its process title over its environment, so a bot's screen browser doesn't show `FABS_BOT_RUN`; it quits by itself when the server dies.
- A CLI that is killed right after it starts never runs a line of a wrapper script. To see such a start, set the provider's binary path to a wrapper (`PUT /api/providers/claude {"binaryPath": ...}`) and watch the wrapper file for opens with inotify: each start opens it once, and twice if it runs.
- A program a bot started in its own session outlives `$C cleanup`, which stops the server's process group. Start the server once more before cleanup, or stop it by its pid.
