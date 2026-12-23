# Usage limit waits

When a Claude Code or Codex bot reaches its usage limit, the chat shows a quiet card instead of a red error: `Reached its usage limit`, with the time it continues or the time the limit resets. With `Continue after usage limits` on (Settings → Providers, off by default), the bot finishes its work by itself after the reset, without anyone writing to it. With it off, the card has a `Continue` button. The wait survives a restart, and Cancel, Stop or a new message end it.

## Sub-features

- `limit-switch` is the `Continue after usage limits` switch at the top of Settings → Providers. It is off on a fresh install, applies to every chat, and survives a reload. The switch is read when a limit is hit, so existing waits keep the mode they started with.
- `limit-card` replaces the error with `--role group --name "Usage limit"`, an hourglass and a status line: `Continues at <time>` with `Cancel` when the switch is on, `Resets at <time>` with `Continue` when it's off. Once the wait ends, the card keeps `Resets at <time>` with no button.
- `limit-sidebar` shows the bot row's preview as `Continues at <time>` or `Limit resets at <time>`. No `Needs you` dot. A turn the bot runs in another chat shows instead while it runs, also `Waiting on <Helper>`, even when a wait ends meanwhile; then the row goes back to the bot's earliest wait. After its last wait ends it reads `Reached its usage limit`.
- `limit-continue` runs the turn again 30 s after the reset, told that its last turn stopped at the limit and to check what's already done. If the limit is still used up when the time comes, it waits again. Nothing is checked before the time, even for a wait of days. A reset time that isn't in the future isn't a wait: the turn ends with its error.
- `limit-latest-window` waits for the latest reset among the used-up windows that apply to the bot's model (a used-up weekly window wins over the session window). A model's own weekly window only counts for a bot set to that model, and nothing blocks while Claude extra usage or Codex credits are left.
- `limit-stagger` continues bots on the same login one at a time, 30 s apart. A bot only moves for a wait closer than 30 s to its own time, never for a later one. After a restart, a wait whose time passed while the server was down moves around the waits still to come, which keep their times.
- `limit-restart` keeps the wait across a normal stop or a crash, also one during the usage check at the continue time. The card always matches a wait that exists. If the time passed while the server was down, the bot continues 30 s after the start. The failed turn doesn't count as a crash try.
- `limit-cancel` ends the wait for good: `Cancel` on the card, or `Stop`, which shows during an automatic wait. The cancelled request isn't sent again with the next message.
- `limit-new-message` replaces the wait: a new message in that chat closes the old card and starts a new turn, which carries the unanswered messages with it.
- `limit-routine` runs a waiting routine once: running it again during an automatic wait does nothing. With the switch off, it runs as usual and takes the wait's place, like a new message.
- `limit-round` lets the other bots in a group round go on while one waits. The waiting bot continues on its own later.
- `limit-helper` never makes a helper bot wait. The asking bot reads `[Reached its usage limit before it finished. The limit resets at <time>. Don't wait for it.]`.
- `limit-deleted` ends the waits of a deleted bot: its cards close, `Stop` goes away, and nothing runs after the reset.
- `limit-other-clis` leaves other CLIs as before: they don't report a reset time, so their bots stop with an error.

## How to get to it (user POV)

- Settings → Providers → `Continue after usage limits`.
- Any chat with a Claude Code or Codex bot whose login reaches a session, weekly or model limit.

## Driving it with control-fabs

Preconditions:

- A launched instance, and the stand-in CLI `scripts/limit-cli` set as both providers' binary, so no real limit is used up. Put each provider's state file in the run folder:
  `$C api PUT /api/providers/claude '{"binaryPath":"<abs>/scripts/limit-cli","env":{"FABS_LIMIT_STATE":"<run>/claude-limits.json"}}'` and the same for `codex` with `<run>/codex-limits.json` and `"FABS_LIMIT_CLI":"codex"`.
- `FABS_LIMIT_STATE=<state file> limit-cli set five_hour=+40 seven_day=+90` marks windows used up until that many seconds from now (`set five_hour=0 seven_day=0` frees them). The stand-in logs every turn and usage check as JSON lines to `<state file>.log`; empty it before each scenario and read it to prove what ran when.
- `FABS_LIMIT_SLOW_MS=3000` in the provider env makes a limited turn take 3 s, to send a second message during it. `FABS_LIMIT_USAGE_SLOW_MS=8000` makes the usage check take 8 s, to stop the server during it. `FABS_LIMIT_CREDITS=5.00` (or `unlimited`) gives the Codex stand-in credits.

Steps:

- **Switch.** `$C api GET /api/auto-continue` is `{"enabled": false}` on a fresh run. Click `--role switch --name "Continue after usage limits"` in Settings → Providers; the API reads `true` after `browser open /`.
- **Wait and continue.** Switch on, `set five_hour=+20`, send a message. `$C wait <thread> --for limit` returns once the card is there; `$C thread <thread>` shows `[limit continues <time> waiting]`. The log shows one limited turn, then nothing until reset + 30 s, then a `claude-usage` check and a turn whose reply starts `Picked up after the limit reset.`
- **Two bots.** Limit two bots in their own chats within a few seconds: their times are 30 s apart, and so are their continued turns in the log.
- **Weekly is later.** `set five_hour=+20 seven_day=+70`: the card shows the weekly time + 30 s. **Recheck:** `set five_hour=+20`, then during the wait `set seven_day=+90`; at the first time the log has a usage check and no turn, and the card moves to the new time.
- **Restart.** `$C server stop` / `$C server start` during the wait: the card and sidebar are back with the same time. For a crash, kill the server's process group and let the reset pass while it's down; it continues 30 s after the start.
- **Restart with two bots.** Limit Chief, then Design, on one login (`set five_hour=+10`): their times are 30 s apart. `server stop`, and `server start` once Chief's time has passed: Design keeps its time and Chief continues 30 s after it, in the log too.
- **Cancel, Stop, new message.** Click `Cancel` (or `Stop`): `[limit resets <time> ended]` and no turn after the reset. Then send `Say hello`; the reply mustn't mention the cancelled request. A new message during a wait instead leaves one waiting card for it.
- **Switch off.** The card reads `[limit resets <time> continue-button]`, the sidebar `Limit resets at <time>`. Nothing runs after the reset; `--role button --name "Continue" --exact` runs it once.
- **Routine.** `$C api POST /api/routines/<id>/run` into a limit, then again during the wait: still one saved turn and one continue. With the switch off, run it into `set five_hour=+5` and again after the reset: the second run answers and the card ends.
- **Sidebar.** Give a bot waits in two chats (the second with a later `seven_day`), clear the limits, and have it answer in a group: its row reads the earlier `Continues at` again. Cancel that wait: the later time. Cancel the last: `Reached its usage limit`. Read the row with `browser text --role button --name "Bot <Name>" --exact`.
- **Delete.** A bot waiting in a group, `$C api DELETE /api/bots/<id>`: its card reads `ended`, no `Stop` or `Cancel` buttons, no saved row, and no turn in the log after the reset.
- **Stop during the check.** With `FABS_LIMIT_USAGE_SLOW_MS=8000`, `$C server stop` 2 s after the continue time, then `server start`: the card still has `Cancel`, and it continues 30 s after the start.
- **Credits.** With `FABS_LIMIT_CREDITS=5.00` on the Codex provider and a used-up Codex window, a Codex turn ends with its error and no card.
- **Group round.** A group with a limited Claude bot first and a Codex bot second, a message without @mentions: the Codex bot answers, the Claude bot continues later.
- **Helper.** Needs one real Haiku turn: set Claude's `binaryPath` back to `""` with `env` `{}` and use a new chat (an old one has stand-in session ids). Limit the Codex stand-in and ask the Claude bot to `message_bot` the Codex bot: the backchannel shows an ended card and the asking bot quotes the reset time.

## Gotchas

- `--for text:<s>` also matches the user's own message, and the stand-in echoes the prompt's first line. Wait for `Picked up after the limit reset` or poll `$C thread`.
- The stand-in's reply echoes the prompt with mentions stripped. Even so, keep group tests to messages without @mentions so replies don't start extra turns.
- Real CLIs can't resume a session id the stand-in made. Use a new chat when switching a provider back to the real binary.
- `$C thread` prints a limit card's date only when it isn't today. Waits of a day or more show the date.
- A wait's timer checks the clock every minute, so a wait can run up to a minute late after the PC slept. To test that early ticks don't continue, shorten the step in a local edit you don't commit.
