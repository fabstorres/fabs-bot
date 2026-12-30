# Direct chat

A user hands one bot a piece of work. Clicking a bot in the sidebar opens its chat in the main pane. The bot works in its own desk folder on the PC, the user watches it live (sidebar status line, avatar motion, a plain-English working line), and the result comes back as a reply and, when it makes something, as a file the user can open from any device. The desk panel beside the chat lists the bot's files and routines. The thread persists across reloads.

## Sub-features

- `chat-open` opens a bot's direct chat from its sidebar row.
- `chat-compose` sends from the composer.
- `chat-live` shows the bot working: status text in its sidebar row, an avatar that turns into thinking dots (a large one between two small ones), works while tools run, and spins once into a happy `^^` face when done. Under the reply, a `--role status` row pairs a small working avatar with one plain-English phrase: the bot's own `set_status` text, else a label for its current tool (`Checking files`, `Working on it`, `Sharing a file`, …). With neither, it shows only the dots, and `Thinking…` is there for screen readers. It never shows commands, paths, `fabsbot · …` names or failure counts, and it disappears when the reply finishes. Tool steps never render in the chat; `$C thread <T>` still lists every one, failed ones included.
- `chat-time-lines` puts a small centered `<time>` above the first message and wherever 15 minutes or more passed since the message before, or the day changed. `Today` and `Yesterday` change by themselves at midnight. To prove older days, change `created_at` in the run's own database (`$C paths`) and reload. 1:1 chats show no names or avatars.
- `chat-file` shows a shared file as a card that opens in a preview dialog.
- `chat-attach` shows pasted, dropped or picked images in the composer as uniform square previews that open the preview dialog, and other files as a name badge. Consecutive sent images form a compact grid in the chat; a single image keeps its proportions. Every image opens the preview dialog on click.
- `chat-attach-draft` keeps each chat's attachments, like its typed draft, across chat switches and reloads until sent or removed. While an upload is pending the composer shows `Uploading…` and Send waits.
- `chat-dictate` streams spoken words into the composer after any typed draft. While listening, `Dictate` turns into `--role group --name "Dictation"` with `Stop dictation`, a `--role timer --name "Dictation time"` (`0:00`, `0:01`, …) and moving dots. Stop leaves the text to edit; Send (or Enter) ends dictation and sends everything heard so far.
- `chat-desk` lists the same file in the desk panel, and it exists on disk.
- `chat-routines` lists the bot's routines in the desk panel, with their schedule or `Paused`, and a switch on each that pauses or resumes it. The change survives a reload.
- `chat-desk-pill` opens and closes the desk from the centered header pill. The pill stays centered with the desk open or closed.
- `chat-persist` keeps the thread and its file after a reload.
- `chat-phone` shows the bot list first on a phone, opens the chat full screen, and Back returns to the list. The desk covers the chat: opening it puts the focus on `Close desk`, `Tab` doesn't reach the chat behind it, and Escape closes it and returns to `Open desk` (an open menu or dialog takes Escape first).

## How to get to it (user POV)

- Click the bot's row in the sidebar, then type in the composer.
- Paste or drop an image into the composer, or pick a file with `Attach` (`+`).
- On a phone, tap the bot's big face at the top or its row in the list.
- Open the desk by clicking the centered pill (avatar and name) in the chat header (`Open desk`). Click it again, or `Close desk`, to close it. Switch between the `Desk` and `Settings` tabs at the top of the desk.

## Driving it with control-fabs

Preconditions:

- Baseline state from the map README.
- `claude` is logged in (`$C doctor` lists `claude`).

- **Open and send.** Run `$C browser click --role button --name "Bot Chief"` and `$C browser wait --role region --name "Thread with Chief"`. Run `$C browser fill --label "Message" --value "Write a file named haiku.md in your desk with a 3-line haiku about coffee, share it with share_file, then reply with one short sentence."` and `$C browser press --label "Message" --key Enter`. The message shows as a black bubble.
- **Grab the thread id.** Run `$C browser eval "document.querySelector('[role=region][data-thread-id]').dataset.threadId"`. It prints a UUID; use it as `<T>`.
- **Watch it work.** Right away, run `$C browser text --role button --name "Bot Chief"`. While the turn runs, the row's preview line shows what Chief is doing instead of its last message. `$C browser text --role log --name "Conversation"` reads the working line under the reply (`Thinking…`, which on screen is only the dots, then a phrase such as `Working on it`). Fast turns can finish before this; that's a gotcha, not a failure. For a slow turn to screenshot, ask for `set_status`, then a Bash `sleep 8`.
- **Shared file arrives.** Run `$C wait <T> --for file` then `$C wait <T> --for idle`. Run `$C thread <T>`. The dump shows `[tool fabsbot · share_file done] [file haiku.md …]` and a closing sentence.
- **Open the file.** Run `$C browser click --role button --name "File haiku.md"` and `$C browser wait --role dialog --name "haiku.md"`. The preview shows the haiku on three lines. Close it with `$C browser press --role dialog --name "haiku.md" --key Escape`.
- **Desk and disk.** Run `$C browser click --role button --name "Open desk"`, then `$C browser snapshot --role complementary --name "Chief's desk" --path direct-chat/desk.aria.txt`. The snapshot contains `button "File haiku.md"`. Read `$C paths` → `workRoot`, then `cat <workRoot>/chief/haiku.md`; the haiku is on disk.
- **Routines.** Seed one with `$C api POST /api/routines '{"botId":"<chief id>","name":"Morning briefing","cron":"0 8 * * *","prompt":"Brief me"}'` and a paused one with `"enabled":false`. Reopen the desk; `--role group --name "Routine Morning briefing"` reads `Every day at 8:00 AM` and the paused one reads `Paused`.
- **Routine switches.** Click `--role switch --name "Enable Morning briefing"`; it unchecks and the row reads `Paused`. `$C api GET /api/routines` shows `"enabled": false` and `"nextRunAt": null`. Click the paused one's switch; it reads its schedule again with a `nextRunAt`. Run `$C browser open /`, reopen the desk, and both switches keep their new state.
- **A deleted routine.** With the desk open, `$C api DELETE /api/routines/<id>`, then click `--role button --name "Run Morning briefing now"`: a toast says `Couldn't run Morning briefing` with `This routine was deleted.`, and the row goes. `Run now` in the bot's settings says the same.
- **Pill and centering.** `Open desk` is the header pill: clicking it opens the desk with `aria-pressed="true"`, clicking it again closes it. Measure `document.getElementById("open-desk")` against its `header`: the centers match (offset 0) at `1440x900` and `1024x768`, with the desk open and closed, and at `430x932`. A chat narrower than 16rem (like `820x900` with the desk open) falls back to the compact row.
- **Attach images.** The harness has no real clipboard, so paste through `$C browser eval`: draw a PNG on a canvas, add it to a `DataTransfer` as `image.png`, and dispatch `new ClipboardEvent("paste", { clipboardData, bubbles: true })` on `[role=textbox][aria-label=Message]`. `$C browser wait --role img --name "image.png"` passes. A pasted `notes.txt` shows as a `notes.txt` badge instead.
- **Drafts follow the chat.** Click `Bot Design`, then `Bot Chief`, then run `$C browser open /` and reopen Chief. The same previews, badges and typed text are back each time, and Design's composer never shows Chief's attachments.
- **Pending upload.** In `$C browser eval`, wrap `window.fetch` so `/api/upload` waits 8 s, then paste. `Uploading…` shows, `Send` is disabled and Enter posts nothing. Switch to another bot and back: the upload still lands in the chat it was pasted into.
- **Preview and remove.** Click `--role button --name "Preview image.png"`: the preview dialog opens with the full image. Escape returns focus to the thumbnail. `--role button --name "Remove image.png"` removes only that attachment without opening the viewer.
- **Sent images.** Send two, three and four consecutive images. Each set forms one `--role group --name "Image attachments"` with two columns; three images use a tall first tile alongside two square tiles. A single image keeps its proportions. Each tile is `--role button --name "File image.png"` with an `img` inside, and clicking it opens the preview dialog. Text and ordinary file cards stay in their original order between image groups. The composer is empty, also after a reload. Repeat at `430x932`: the grid stays inside the conversation and every tile remains reachable.
- **Dictate.** Headless Chromium has no microphone, so before clicking `Dictate` replace `window.SpeechRecognition` and `window.webkitSpeechRecognition` through `$C browser eval` with a test class that records `start` / `stop` / `abort` and keeps itself on `window`; call its `onresult` with `{ results }`, where each result is `Object.assign([{ transcript }], { isFinal })`. Fill `Hi Chief,`, click `Dictate`, push a final and an interim segment: the textbox reads the draft plus both segments. `$C browser wait --text "0:03"` passes as the timer ticks. `Stop dictation` brings `Dictate` back with the text still editable; Send gives a real reply. Starting again and clicking `Send` while listening sends the heard text, and a result pushed afterwards leaves the composer empty. Calling `onerror({ error: "not-allowed" })` shows `Microphone access is blocked`; `no-speech` shows nothing.
- **Persistence.** Run `$C browser open /`, `$C browser click --role button --name "Bot Chief"`, and `$C browser wait --role button --name "File haiku.md"`. The thread and its file card survive the reload.
- **Phone.** Run `$C browser start --viewport 430x932` and `$C browser open /`. The list shows big faces (`Open Chief`) above the rows. Click `Bot Chief`; the chat fills the screen. `Open desk` opens the desk full screen; `Close desk` and then `Back` return to the list (`$C browser count --role region --name "Thread with Chief"` prints `0`).
- **Proof.** Capture `$C browser snapshot --role region --name "Thread with Chief" --path direct-chat/thread.aria.txt`, `$C browser screenshot --path direct-chat/thread.png`, the viewer pair, the desk pair, the phone list and chat pairs, and `$C thread <T> > .verify/artifacts/<run>/direct-chat/thread.txt`.

## Gotchas

- Bots sometimes answer in prose instead of calling the tool you asked for. If `$C thread` lacks `fabsbot · share_file`, that drive failed. Rephrase ("use the share_file tool") and retry.
- Claude loads app tools lazily, so the first turn of a session is slower. Give `wait` 150 s.
- The live status line exists only while the bot works. Read it right after sending, or skip it with a note; don't fail the feature on it.
- The file card in chat and the desk entry share the name `File haiku.md`. Scope desk assertions to `--role complementary --name "Chief's desk"`.
- `browser start` restarts Chromium. Switching to the phone viewport drops the open chat; reopen it. It also opens a new tab, and drafts live in the tab's session storage, so every composer starts empty.
- The app looks up the speech API when `Dictate` is clicked, so a test class installed after load is used. It only shows `Dictate` if the browser had a speech API at load; headless Chromium does.
- `document.querySelector("footer")` finds the sidebar's footer first. Scope composer reads to `[role=region][data-thread-id] footer`.
- Clicking a bot opens its most recent direct thread. A routine without a thread of its own runs in this 1:1 (a quiet run leaves it exactly as it was); routines saved earlier with their own thread keep using it. Other threads with the bot are listed under `Chats` in its desk panel.
- Each routine in the desk panel has a `Run <name> now` button that shows on hover or focus. It starts a run at once, even for a paused routine. Add or delete routines in the bot's full editor (`Settings` tab → `More settings`).
