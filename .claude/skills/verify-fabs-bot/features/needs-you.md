# Needs you

When a bot needs the user, it asks instead of guessing. A question arrives as a card of lettered options that the user answers with one tap, or several taps and `Done` on a "Choose all that apply" card. The answer stays inside the card, which collapses to the chosen rows; no user bubble echoes it. A bot in "Ask me before acting" mode pauses before running commands or editing files and shows an Allow / Deny card. Waiting bots are flagged in the sidebar (amber `Needs you` dot, an avatar that turns into a "!", and `Waiting for your answer` as the preview line) until the user responds.

## Sub-features

- `needs-question` shows a question card with lettered options; tapping one records it in the card (no user bubble) and the bot continues.
- `needs-multi` shows `Choose all that apply` and a `Done` button on an `ask_user` card sent with `multi: true`; tapped options toggle (`aria-pressed`), `Done` sends them all.
- `needs-steps` shows several questions from one `ask_user` call (its `questions` list, 2 to 5) as steps in one card. Options only mark a pick; `Next`, `Skip` and `Back` move between questions, and the last step sends every answer in one message to the bot. The card keeps its height between steps, and afterwards `Back` / `Next` look through the answers.
- `needs-close` closes a whole set with the × (`Close questions`). Open questions read `Skipped`, the bot hears nothing and starts no turn, and the `Message` box gets the focus. If another device already answered part of the set, the bot gets that answer in its one message instead.
- `needs-other` makes a `Something else` row (the greeting card, or `ask_user` with `allowOther: true`) focus the composer instead of answering. While any question card is open the composer reads `Type your answer, or talk about something else`, and what you send fills the card's answer instead of posting a bubble. In a card with steps it reads `Type your answer`, fills the question that is showing and goes on to the next one.
- `needs-question-flag` marks a bot that asked and has not been answered with the `Needs you` dot in its sidebar row.
- `needs-backchannel` surfaces a question asked inside a bot↔bot backchannel on both bots' rows (`Waiting for you in <A> ↔ <B>`); clicking either row opens that backchannel at the question.
- `needs-approve` blocks an "ask"-mode bot on an Allow / Deny card before a risky tool; Allow runs it.
- `needs-deny` makes Deny stop the action, and the bot reports it didn't happen.
- `needs-persist` keeps the `Needs you` dot while the question is open, across reloads and server restarts. A typed reply closes the question.
- `needs-stop` makes Stop deny a pending approval and drop work queued before the stop.
- `needs-secret` shows a Secrets card when a bot calls `request_secret`. The bot's row reads `Needs a secret: <name>` with the `Needs you` dot until the user submits a value or taps `Not now`.
- `needs-secret-env` puts a submitted value in the bot's environment under its env key from the next turn on. It never appears in messages, the secrets API, SQLite or the server log, and the bot editor lists the key name with `Remove`.

## How to get to it (user POV)

- Any bot may ask a question while it works; the card appears in the thread.
- A bot whose Autonomy is `Ask me before acting` (bot editor) produces approval cards.
- Scan the sidebar for amber `Needs you` dots.

## Driving it with control-fabs

Preconditions:

- Baseline state from the map README. `Careful` exists with Autonomy `Ask me before acting`.
- `claude` is logged in.

- **Ask.** Run `$C browser click --role button --name "Bot Chief"`, `$C browser fill --label "Message" --value "Use ask_user to ask me which fruit to put on a smoothie: mango, banana or berries. Then wait."` and `$C browser press --label "Message" --key Enter`. Get `<T>` with the README eval, then run `$C wait <T> --for question`. The chat shows `--role group --name "Question: …"` with buttons `A mango`, `B banana`, `C berries` (case follows the bot).
- **Flagged while unanswered.** Run `$C wait <T> --for blocked`, then `$C browser snapshot --role complementary --name "Bots" --path needs-you/flagged.aria.txt`. Chief's row holds `img "Needs you"` and its text reads `Waiting for your answer`.
- **Answer.** Click the option by its full name from the snapshot, for example `$C browser click --role button --name "B banana"`. The card collapses to `list "Your answer"` holding `listitem: B banana`, no user bubble appears, and `$C wait <T> --for idle` ends with a reply that uses banana. `$C thread <T>` shows the answer as a user message tagged `[answer to <messageId>]`; the web app hides it, including after `browser open /`.
- **Multi-select.** Ask `Call your ask_user tool now with multi: true and allowOther: true, asking which launch areas you should track, with exactly these options: Marketing site, Pricing page, Docs, Support macros. Then end your turn.` The card reads `Choose all that apply`, ends in `E Something else`, and `Done` is disabled. Click `A Marketing site` and `C Docs` (both `[pressed]`), then `$C browser click --role button --name "Done" --exact`. The card collapses to the two picks, `$C thread` shows `multi answered=-1 picked=0,2`, and the reply uses both.
- **Steps.** Ask `I'm planning a small dinner. Use ask_user once, with its questions list, to ask me three things together: 1) What should the main dish be? (Pasta, Tacos, Curry; allowOther true) 2) Which sides should I make? (Salad, Garlic bread, Roast vegetables; multi true) 3) When should guests arrive? (6 pm, 7 pm, 8 pm). Then end your turn. When I answer, repeat every answer back in one short list.` The chat holds one new card with `img "Question 1 of 3"`, `Skip` and a disabled `Next`. Click `B Tacos`, `Next`, `A Salad`, `C Roast vegetables`, `Next`, then `Back` twice: the picks are still `[pressed]`. Click `D Something else`, fill `Mushroom risotto` and press Enter: the card shows question 2. Click `Next`, then `Skip`. The card shows question 1 with your answer and `Next` leads to `Skipped` on the last one. `$C thread` has one hidden user message with all three questions, and the reply lists them.
- **Steps from an older client.** With a set open, answer its questions one by one with `$C api POST /api/messages/<messageId>/answer '{"partIndex":<n>,"option":0}'` (the part indexes are in `$C api GET /api/threads/<T>/messages`). The card in the browser moves to the next open question, `needsYou` stays `true`, and the bot starts only after the last one.
- **Close the steps.** Open a set as above, pick `A Pasta`, then run `$C browser click --role button --name "Close questions"`. The card reads `Skipped`, `Message` has the focus, `needsYou` is `false`, and `$C thread` has no new message. Send `What is the capital of Peru?`: the bot answers only that. Then open another set, answer its second question through the old API call, and click the ×. `$C thread` gets one hidden user message with that answer and `Skipped` for the rest, and `$C api POST /api/messages/<messageId>/close '{"partIndex":<n>}'` afterwards adds nothing.
- **Something else.** Click `<Letter> Something else`; `document.activeElement` is the `Message` box and its `aria-placeholder` is `Type your answer, or talk about something else`. Fill and press Enter. The card collapses to that row's letter with your text, `$C thread` shows `custom="…"`, and the hidden user message reads `<Letter>. Something else: <text>`.
- **Approve.** Open `Bot Careful`, run `$C browser fill --label "Message" --value "Run this exact bash command: touch approved.txt — then tell me if it worked."` and press Enter. Get `<A>`, then run `$C wait <A> --for approval` and `$C wait <A> --for blocked`. The card `--role group --name "Approval: Bash"` shows `touch approved.txt`. Click `$C browser click --role button --name "Allow"`; `$C browser wait --text "Allowed"` passes as the card flips. After `$C wait <A> --for idle`, `ls <workRoot>/careful/approved.txt` (from `$C paths`) succeeds.
- **Deny.** Repeat with `touch denied.txt` and click `Deny`. `$C browser wait --text "Denied"` passes, the bot says it couldn't run it, and `<workRoot>/careful/denied.txt` does not exist.
- **Persist.** Ask Chief a question as above and leave it open. Run `$C browser open /`; Chief's row still holds `img "Needs you"`. Needs you is derived from stored messages, so it also survives a server restart (check by restarting the server on the same `FABS_DATA_DIR`; `cleanup` deletes the data). Then type an answer into the composer instead of tapping: the card collapses to your typed answer and the dot goes away (`$C browser count --role img --name "Needs you"` prints `0`).
- **Question in a backchannel.** In Chief's chat, send `Use the message_bot tool to tell Design exactly this: 'Please call your ask_user tool right now to ask the user which color they prefer: red or blue. Do not answer for them.' Then reply to me with one short sentence.` Poll `$C api GET /api/threads` until the `backchannel` row has `needsYou: true`. Run `$C browser open /`; `$C browser count --role img --name "Needs you"` prints `2`. Click `Bot Design`; `Thread with Chief ↔ Design` opens and holds `Question: …`. Tap an option; both dots clear.
- **Answer while streaming.** Ask `@Chief first call ask_user asking which fruit for a smoothie: mango, banana or berries. Right after that, without waiting, write a detailed 600-word essay on the history of smoothies.` After `$C wait <T> --for question`, check that the message is still `streaming`, then type an answer (or tap an option). After `$C wait <T> --for idle`, `$C thread <T>` shows `answered=-1 custom="…"` (typed) or the option index (tapped), and `needsYou` is `false` in `$C api GET /api/threads`.
- **Stop.** Ask Careful to `touch stopped.txt` and wait for the approval card. Send a second message `reply with only QUEUED_TURN_RAN`, then click `$C browser click --role button --name "Stop" --exact`. Within a few seconds the card reads `Denied` and `$C wait <S> --for text:Stopped` passes, `stopped.txt` doesn't exist, and `$C thread <S>` never shows `QUEUED_TURN_RAN`.
- **Secret.** In Chief's chat, send `Use your request_secret tool now to ask me for a Demo API key: name 'Demo API key', env_key DEMO_API_KEY, description 'Find it in Demo under Settings, then API.' Then end your turn.` Run `$C wait <T> --for secret`, then `$C wait <T> --for blocked`. The card is `--role group --name "Secret: Demo API key"`, and Chief's row reads `Needs a secret: Demo API key` with `img "Needs you"`. Run `$C browser fill --label "DEMO_API_KEY" --value demo_secret_token_987654` and click `Submit` (`--exact`). `$C browser wait --text "Saved securely"` passes, the dot clears, and a user bubble `I saved Demo API key securely…` starts Chief's next turn.
- **Secret in env.** Ask Chief to run `printf "len=%s\n" "${#DEMO_API_KEY}"` and report it: it says 24. Then `grep -c demo_secret_token_987654` prints `0` for `$C api GET /api/threads/<T>/messages`, `$C api GET /api/bots/<chief>/secrets` (names only), `<dataDir>/fabs-bot.db*` (use `grep -a`) and `server.log`, and `stat -c %a <dataDir>/bot-secrets.json` prints `600`.
- **Secret removal.** Open desk, `Show settings`, `Edit Chief`. The dialog holds `--role group --name "Secret DEMO_API_KEY"`; click `Remove DEMO_API_KEY` and the row and the API entry are gone.
- **Secret declined.** Ask for another secret and click `Not now`. The card reads `Not added: <name>`, a user bubble tells the bot to carry on without it, and `needsYou` is `false`.
- **Proof.** Capture `needs-you/question.aria.txt` plus `.png` before answering, `needs-you/answered.aria.txt` after, `needs-you/approval.aria.txt` plus `.png` while pending, and `$C thread` dumps for `<T>` and `<A>`.

## Gotchas

- The decided card's result is a `status` region, which takes no accessible name from its text. Assert it with `--text "Allowed"` or `--text "Denied"`, not `--role status --name`.
- Use `--exact` for short button names like `Stop`. Without it, any button whose name contains "stop" matches first.
- After Stop, the last message is the user's queued one, so `wait --for idle` never passes. Wait for `text:Stopped` instead.
- Option buttons are named `<Letter> <option text>`. Read the snapshot for the exact text the bot chose.
- The composer placeholder is drawn beside the editor, so ARIA snapshots don't show it. Read it from the textbox's `aria-placeholder`.
- A typed message only answers the card when it has no attachments and @mentions no bot other than the card's. Otherwise it posts normally and closes open cards with `answered=-1` and nothing chosen; that card shows only its question.
- That also closes every open question of a card with steps. Answers that had already reached the PC still go to the bot, in a hidden message before yours.
- The × only exists on an open set. On a single question the API answers 400 `can't close that`. The bot isn't told about it, so a later reply may still call the card open.
- Picks in a card with steps live in the open page. A reload before the last step starts again at the first unanswered question.
- The iPhone app shows a set as separate cards without `Skip`. The bot waits until each one has an answer.
- In a group with two open cards, typing answers the newest one. The other stays open and keeps the `Needs you` dot.
- A new bot's greeting card is a question too, but it never raises `Needs you`. Count dots knowing that.
- A question in a direct chat or a backchannel puts the `Needs you` dot on the bot's row. A question in a group chat puts it on that group's `Thread: <title>` row instead. A bot with several chats shows one dot if any of them waits.
- While a question is pending, clicking that bot's row opens the pending thread, not its usual direct chat. Answer it (or use the desk's `Chats`) before driving the direct chat.
- History survives `browser open /`. `Back` after a reload can land in a chat from before it; `browser start` gives a clean history.
- Approval cards only come from Claude bots in "ask" mode. A Codex bot in that mode is sandboxed to its desk instead and never shows a card.
- Reads (`Read`, `Grep`, web fetches) never prompt in ask mode. Use a command or a file write to trigger a card.
- An approval card waits up to an hour. A card left open after its bot's turn has ended (the CLI crashed or was killed) reads `Denied` when you tap either button, and nothing happens.
- An ARIA snapshot of a Secrets card prints the typed value even though the field is a password. Snapshot before typing, or replace the value in the `.aria.txt` before sharing it.
- A typed reply doesn't close a Secrets card, unlike questions and screen hand-overs. It stays open until `Submit` or `Not now`, so one card being saved never settles another.
- A bot only gets a saved secret in later turns, since its environment is set when the turn starts.
- An approval blocks the bot's turn until answered. Always click Allow or Deny, or run `cleanup`, so the CLI doesn't hang.
