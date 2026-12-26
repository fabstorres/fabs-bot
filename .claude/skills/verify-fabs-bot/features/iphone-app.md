# iPhone app

The iPhone app in `mobile/` is a client for one PC. On first launch it opens on a connect screen with no account: the user scans the pairing code from This PC, or pastes the pairing link, and lands on the list of bots and group chats. The list shows each bot's shape, name, label, last message, unread and needs-you marks, and what the bot is doing, and it updates live. A round button opens a sheet that names the PC, says whether it is connected, and disconnects this iPhone. When the PC stops answering, the last list stays on screen under an offline note. When the PC removes the iPhone, the app goes back to the connect screen and says so.

Tapping a row opens the chat the web app would open, including a chat between bots that needs the user. The chat has a floating header (round back button, a pill with the shape, the name and what the bot is doing), message bubbles with Markdown, tool steps, questions, approvals, files and pictures, and a message box with a + button for photos, a draft per chat, Send and Stop. Cards the iPhone can't handle (visuals, screens, app sign-ins, secrets, webhooks) say to open Fabs Bot on the PC, and parts it doesn't know are left out.

A round + button on the list opens `New bot`. It shows the web app's six suggestions one at a time, and `Start chat` makes that bot on the PC and opens its chat. `Make your own` picks a color, a shape and a name instead.

## Sub-features

- `app-connect` opens on `Fabs Bot`, one line of text and `Connect to your PC`, with `Paste a link instead` under it. At accessibility text sizes the shapes around the title are hidden. At the largest sizes the screen scrolls, the title and button labels stay centred, and no text runs under the clock or behind a button.
- `app-scan` opens the camera with `Point the camera at the pairing code` and a `Close` button.
- `app-bad-code` says in plain words when a code is expired or used, when the PC can't be reached (and that Tailscale must be on), when a link points outside Tailscale, and when a code isn't from Fabs Bot.
- `app-pair` redeems the code through `POST /pair`, keeps the token in the Keychain, and shows `App on iPhone` in Paired devices.
- `app-list` lists bots and groups by recency with unread and needs-you marks, the bot's label as a chip, and long names and large text sizes that still fit. At accessibility text sizes a row puts the name on up to two lines with the time under it, and leaves the label out. A text size change shows at once in the open app, without a relaunch. The harness sets the default `large` size before the flow, so the first change always changes the screen. When the screenshot doesn't change, the harness writes a FAIL line to `checks.txt`, finishes the flow, and fails the run at the end. A changed screenshot doesn't prove the text grew, so check that in the pictures.
- `app-live` shows `Working on it`, then `Unread` and the reply, then `Needs you`, and renames, as they happen on the PC.
- `app-search` filters by name, label, role and last message, and says `Nothing matches "<text>".`
- `app-pc` opens the PC sheet with `Connected, all quiet` or `Connected, N bots working`, and `Disconnect this iPhone`. At the largest text sizes the sheet scrolls to the button.
- `app-offline` shows `Can't reach <PC>` and `Showing the last list` over the kept list, and clears it once the PC answers again. Opened while the PC is off, the app shows `Can't reach <PC>` within a few seconds instead of waiting forever. When iOS reports that the network is gone, the app shows `This iPhone is offline` and keeps retrying with pauses of up to 30 seconds. When iOS reports the network back it tries at once; otherwise the next try connects.
- `app-resume` reconnects after a relaunch and after coming back from the background, without pairing again.
- `app-disconnect` forgets the PC on the iPhone and removes the device on the PC. It also clears the chats and drafts and stops any send still under way, so nothing reaches the next PC. Removing the device is best effort, so disconnecting offline still works. If the Keychain can't delete the saved connection, the app says `Couldn't disconnect`, that the iPhone is still paired with the PC, and offers `Try Again`. It stays paired and reconnects. The simulator can't make the Keychain fail, so check that case in code.
- `app-removed` goes back to the connect screen with `This iPhone was removed on your PC` when the PC removes it.
- `app-empty` says `No bots yet. Tap + to make one.` when the PC has no bots.
- `app-links` starts the app on the first screen, the list or the connect screen, for any `fabsbot://` link. While the app runs, a link leaves the open screen as it is, also with the PC sheet or the camera open.
- `app-new-bot` shows the suggestions in a row that stops at each one, with the bots next to it faded at the edges and a dot for each. Tapping a faded one brings it to the middle. `Start chat` makes that bot the way the web app does (`POST /api/bots`) and opens its chat. Back from there goes to the list. VoiceOver reads each suggestion's name, role, place in the row and whether it is selected.
- `app-own-bot` opens from `Make your own` with the web app's blank bot: a purple blob and no name. The big shape follows the picked color and shape, and `Start chat` stays off until there is a name. Back goes to the suggestions and keeps what was picked and typed. The swipe from the left edge is off here, so it can't throw that away.
- `app-new-bot-problems` turns `Start chat` off without a connection, with the list's `Can't reach <PC>` note. While the bot is being made the button says `Starting…`. When it doesn't work, the screen stays, keeps the name, and says `Couldn't start the chat.` with the reason. The app asks the PC for its bots before it makes one, so if the PC made the bot but its answer got lost, trying again opens that bot instead of making a second one. If the connection drops on the way, it says `The connection to your PC dropped. Try again.` If this iPhone disconnects, pairs with another PC or opens another chat while the bot is being made, the late answer is dropped: no chat opens and nothing from the first PC reaches the lists.
- `app-network` lets plain HTTP reach Tailscale names (`*.ts.net`) and Tailscale addresses (`100.64.0.0/10`) only. The app refuses any other plain-HTTP link before it sends anything, and iOS refuses the rest.
- `chat-open` opens a bot's chat from its row (or the chat between bots that needs you), shows `Working on it` in the header pill, and goes back with the back button or a swipe from the left edge.
- `chat-send` sends from `Ask <name>`, shows Markdown (lists, bold, code, tables that scroll sideways, long links and words), lets the user copy text, and keeps a draft per chat.
- `chat-questions` answers with one letter, several letters and `Done`, or `Something else` plus typed text. Typed text stays with the question it was started for: if that question gets answered elsewhere, `Send` keeps the text and says so, and the next `Send` posts it as a message unless the user picks `Something else` on another question. Only `Something else` holds a question for an empty box: clearing the text, or answering that question with a letter, lets the next text go to the newest open question, or out as a message. VoiceOver reads each chosen letter as `Your answer, <letter>`, followed by the answer's text.
- `chat-approvals` shows the whole command with `Deny` and `Allow`, then `Allowed` or `Denied`, also when it was answered on the PC.
- `chat-files` shows file chips and pictures loaded with the token header, and opens files in the share sheet.
- `chat-photos` adds photos from the library or camera and sends them as JPEG or PNG, never HEIC.
- `chat-stop` stops a working bot.
- `chat-pc-only` shows a card that says to open Fabs Bot on the PC for visuals, screens, app sign-ins, secrets and webhooks. Parts a newer PC sends that the app doesn't know are left out, and live updates it doesn't know are ignored.
- `chat-limit` shows a bot's usage limit like the PC does: `Reached its usage limit` with `Resets at <time>` and `Continue`, or `Continues at <time>` and `Cancel` when the PC continues by itself, and no button once the wait ends. The button sits under the text, so the title keeps its width at large text sizes. `Stop` shows during a wait the PC continues by itself.
- `chat-paging` loads the newest 50 messages first and older pages while scrolling up, keeps the place while replies arrive, and offers `Newest messages`.
- `chat-offline` keeps the text and photos with `Not sent: …` when the PC can't be reached, and sends once when it is back. Until the chat has reloaded after reconnecting, `Send` answers `Not sent: this chat is still loading`, so a message that already reached the PC clears the draft instead of going twice. That note goes once the chat has loaded. If that reload fails, `Couldn't refresh this chat` offers `Try again` and keeps the last messages on screen.
- `chat-read` marks the open chat read, including replies that arrive while it is open or while the app was in the background, but only once its messages have loaded.
- `chat-deleted` says `This chat was deleted on your PC.` with `Back to chats`.

## How to get to it (user POV)

- First launch of the app on an iPhone, then `Connect to your PC` (camera) or `Paste a link instead`.
- On the PC, Settings → This PC → `Pair a device` shows the code and link the app takes.
- The round PC button at the top left of the list, and the round search button at the top right.
- Any row in the list opens its chat.
- The round + button right of the search button opens `New bot`.

## Driving it with control-fabs

Preconditions:

- `control-fabs` does not drive the app. iPhone builds and checks happen on a Mac with Xcode, never on GitHub: CI only installs the app's dependencies, checks its types and runs `bun test src`. Build the app and check the build as in **Build** below, then install it on a booted simulator.
- The harness is `bun mobile/e2e/run.ts`, which also needs Maestro 2.13.0. Without Maestro, start the same test PC by hand and use the app yourself, in the order of the flows below.
- The harness starts its own Fabs Bot server on port 4890 with scratch `FABS_DATA_DIR`, `FABS_WORK_ROOT` and `CLAUDE_CONFIG_DIR`. On every start it checks that the server it started is still running and that `/api/host` reports the run's scratch `workRoot`, so it never drives another server on that port. Stand-in `tailscale` and `claude` CLIs in `mobile/e2e/stand-ins` give the server a Tailscale name and address and answer bot turns without a login.
- The test PC needs the Tailscale address `100.64.0.10` on its loopback, `/etc/hosts` lines for `pc.fabs-e2e.ts.net` and `pc.fabs-e2e.test`, and the computer name `fabs-e2e`. The app then reaches the server by a Tailscale name, so the server treats it as a remote device.
- `mobile/e2e/flows/app.yaml` runs every flow in order. Screenshots land in `mobile/e2e/out/screens/<step>-light.png` and `-dark.png`, the whole run in `mobile/e2e/out/run.mp4`, and each server-side check in `mobile/e2e/out/checks.txt`. `FABS_E2E_OUT` picks another folder, which the harness clears first only when it is empty, new, or marked as its own by a `.fabs-e2e-out` file. Any other folder stops the run.

- **Before the app starts.** `checks.txt` shows that both names resolve to the Tailscale address, that the computer is named `fabs-e2e`, that the API answers on loopback, and that it answers `401` over the Tailscale name with no token and with a made-up token.
- **Build.** From `mobile/`, with the simulator's id in `SIM`:

  ```sh
  bunx bun@1.4.5 install --frozen-lockfile
  bunx expo prebuild --platform ios --no-install
  (cd ios && pod install)
  xcodebuild -workspace ios/FabsBot.xcworkspace -scheme FabsBot -configuration Release -sdk iphonesimulator \
    -destination "platform=iOS Simulator,id=$SIM" -derivedDataPath build -jobs 4 ARCHS=arm64 ONLY_ACTIVE_ARCH=YES \
    CODE_SIGN_IDENTITY=- CODE_SIGNING_ALLOWED=YES CODE_SIGNING_REQUIRED=NO build
  ```

- **After every build**, check the network rules and the Keychain entitlement. Each command must succeed:

  ```sh
  APP=build/Build/Products/Release-iphonesimulator/FabsBot.app
  plutil -extract NSAppTransportSecurity json -o - "$APP/Info.plist" |
    jq -e '.NSAllowsArbitraryLoads == false and (.NSAllowsLocalNetworking // false) == false and (.NSExceptionDomains | keys) == ["100.64.0.0/10", "ts.net"]'
  segedit "$APP/FabsBot" -extract __TEXT __entitlements build/entitlements.plist
  plutil -extract application-identifier raw build/entitlements.plist | grep '\.codes\.fabs\.bot\.mobile$'
  ```

  The first one proves that arbitrary loads and local networking are off, and that plain HTTP reaches only `ts.net` and `100.64.0.0/10`. The last two read the simulated entitlements from the app itself. The team prefix in front of the app id varies, so the check leaves it out.
- **First launch** (`first-launch.yaml`). The app opens on `Connect to your PC`. Shot `01-connect`.
- **Camera** (`scan.yaml`). `Connect to your PC` opens the camera screen. Shot `02-scan`. The simulator has no camera, so scanning itself is untested.
- **Bad codes** (`bad-codes.yaml`). A made-up code says `expired or was already used` (shot `03-bad-code`). A closed port says `Can't reach your PC` and names Tailscale. A used code says `expired or was already used`. A link to `pc.fabs-e2e.test` over plain HTTP says `points outside Tailscale`, and `checks.txt` shows the code still works afterwards, so the app never sent it. A plain-HTTP link to a public address says `points outside Tailscale`, and a link to another site says `isn't from Fabs Bot`.
- **Pair** (`pair.yaml`). Pasting a link to `pc.fabs-e2e.ts.net` opens the list. `checks.txt` shows exactly one device named `App on iPhone`. Shots `04-list` and `05-list-large-text` (accessibility extra large).
- **Live updates** (`live-updates.yaml`). The harness sends `Design` a message through the API. Its row shows `Working on it` (shot `06-live-working`), then `Unread` and `Done`. A question from `Inbox Triage` shows `Needs you`, and a rename shows `Design Studio` (shot `07-live-needs-you`).
- **Search** (`search.yaml`). `tri` keeps `Inbox Triage` and hides `Design Studio` (shot `08-search`). `zzz` shows `Nothing matches "zzz".`
- **PC sheet** (`pc.yaml`). The PC button opens `Connected, all quiet`. Shot `09-pc`.
- **PC stops** (`pc-offline.yaml`). The harness stops the server: `Can't reach` shows over the kept list (shot `10-offline`). It starts the server again: the note clears.
- **Reopen** (`relaunch.yaml`, `background.yaml`). After the app is closed and opened, the list comes back without pairing. After it goes to the background while the server restarts, a new message still shows `Working on it`.
- **Open while the PC is off** (`offline-launch.yaml`). With the server stopped, the app opens on the list screen with `Can't reach fabs-e2e` and no `Connecting` spinner (shot `11-offline-launch`). Once the server starts, the list comes back.
- **Disconnect** (`disconnect.yaml`). `Disconnect this iPhone` → `Disconnect` goes back to the connect screen, and `checks.txt` shows no devices left.
- **Tailscale address** (`tailnet-ip.yaml`). A link to `100.64.0.10` over plain HTTP pairs.
- **Empty list** (`empty-list.yaml`). With every bot deleted, the list says `No bots yet. Tap + to make one.` Shot `12-empty`.
- **Open a chat** (`chat-open.yaml`). `Meal Prep` opens while it works: the header says `Meal Prep, Working on it` and `Stop` shows (shot `14-chat-working`). When the reply lands, `checks.txt` shows the chat is read. A swipe from the left edge goes back to the list.
- **Send** (`chat-send.yaml`). If the keyboard's slide-to-type intro shows, the flow taps its `Continue`. `Show me the plan [markdown]` is sent once (`checks.txt`), and the reply shows a list, a table, a code block, a long link and a long word (shots `15-markdown`, `16-markdown-large-text`). A half-written draft is still there after going back and opening the chat again.
- **Questions** (`chat-questions.yaml`). `Inbox Triage` opens on its question (shot `17-question`). `B Thursday` answers it. A multi question takes `A Kitchen` and `C Garden` (shot `18-several-answers`) and `Done`. `C Something else` plus `Teal` answers an open question (shot `19-typed-answer`).
- **Approvals** (`chat-approval.yaml`). `[approve]` shows `Wants to use Bash` with the whole command (shot `20-approval`). `Allow` gets `Allowed` and the bot's `Done. I cleaned the build cache.` A second one is denied on the PC: the card turns `Denied` with no buttons left (shot `21-approval-answered-elsewhere`).
- **Copy** (`chat-copy.yaml`). Long-press on `Write it out slowly [slow]` in `Meal Prep` → `Copy`, and `checks.txt` shows it on the clipboard.
- **Photos** (`chat-photo.yaml`). The harness adds a HEIC photo to the simulator. `Add photos` → `Choose from Library` picks it (shot `24-photo-draft`), and after sending, `checks.txt` shows the PC got a JPEG or PNG (shot `25-photo-sent`).
- **Files** (`chat-files.yaml`). `[file]` shows the `week-plan.md` chip and the `chart.png` picture (shot `22-files`). Tapping the chip opens the share sheet (shot `23-share-sheet`). The flow ends back on the list.
- **Stop** (`chat-stop.yaml`). `[slow]` then `Stop` ends the reply with `Stopped.` (shot `26-stopped`), and `checks.txt` shows it ended early.
- **PC-only cards** (`chat-cards.yaml`). `Chief of Staff` still has its opening question, and `A Day-to-day ops` answers it. Then `[cards]` shows `Monthly budget` and `Weather API key` cards that say to open Fabs Bot on the PC (shot `27-pc-only-cards`). `[limit]` then shows `Reached its usage limit`, `Resets at <time>` and `Continue` (shot `27-usage-limit`, and at the `accessibility-extra-large` text size `27-usage-limit-large-text`). The flow doesn't tap `Continue`: the PC first checks the bot's usage, which takes up to 15 s with the stand-in, and then runs the turn into the limit again. By hand, `Continue` stays dimmed for that long, then the card settles and a new one shows. With `PUT /api/auto-continue` set to `{"enabled":true}`, the next card says `Continues at <time>` with `Cancel`.
- **Group** (`chat-group.yaml`). The group chat names who is speaking (shot `28-group`).
- **Long chat** (`chat-long.yaml`). The harness makes `Long Chat` with 70 messages and 70 replies. It opens on `Reply 70` (shot `29-long-chat`), loads older pages up to `Message 1 [now]` (shot `30-long-chat-start`), stays there while `Reply 71` arrives, and `Newest messages` jumps down to it.
- **Offline** (`chat-offline.yaml`). With the server stopped, sending keeps the text with `Not sent: …` (shot `31-offline-not-sent`). Once the server is back, `Send` delivers it exactly once (`checks.txt`).
- **Background** (`chat-background.yaml`). A reply that lands while the app is in the background shows when the app comes back, and `checks.txt` shows the chat is read. This runs twice: once while the connection stays open, and once after the server restarts, where the reply must show only once.
- **Chat between bots** (`chat-relay.yaml`). A bot asks `Inbox Triage`, whose row then says `Needs you`. The row opens the private channel (shot `32-chat-between-bots`), and `A Tuesday` answers it.
- **Deleted and empty chats** (`chat-deleted.yaml`). Deleting the open chat on the PC shows `This chat was deleted on your PC.` (shot `33-chat-deleted`). Opening the bot again starts an empty chat with its shape, name and role (shot `34-empty-chat`). The flow doesn't delete the bot itself; check by hand that deleting it while its chat is open shows `This bot was deleted on your PC.`
- **New bot** (`new-bot.yaml`). `New bot` opens on `Chief of Staff` (shots `35-new-bot` and `36-new-bot-large-text`). Four swipes stop on `Engineer` (shot `37-new-bot-engineer`). `Start chat` opens its chat with `What should I own for you?` (shot `38-new-bot-chat`), and `checks.txt` shows the PC has one `Engineer` with that suggestion's shape, color and role. `Back` lands on the list. Then `Make your own` → `Pink color`, `Flower shape`, `Garden Helper` (shot `39-make-your-own`). With the server stopped, `Start chat` is off and the name is still there (shot `40-make-your-own-offline`). Once the server is back, it makes the bot, and `checks.txt` shows that too. The flow deletes both bots at the end.
- **Removed on the PC** (`device-removed.yaml`). The harness removes every device: the app goes back to the connect screen with `removed on your PC`. Shot `13-removed`.

## Gotchas

- The simulator build is signed locally, ad hoc and without a team (`CODE_SIGN_IDENTITY=-`). Built with `CODE_SIGNING_ALLOWED=NO`, the app gets no simulated entitlements, the Keychain answers `-34018`, and pairing ends with `This iPhone couldn't save the connection`.
- A text size change only shows where React redraws something below the native screen. Each clone of a react-native-screens screen marks itself for layout without telling its parent, so the text's own re-measure stops there. The app puts the text size into the stack's `contentStyle`, which redraws every screen. A change above the `Stack` only works when the same commit also redraws the screen, such as the one-time catch-up of the screen's native size. That's why it worked once on the connect screen and never on the list.
- The first time the keyboard opens, the simulator covers it with the slide-to-type intro. `bad-codes.yaml` taps its `Continue` when it's there, so shots show the keys. Setting `DidShowContinuousPathIntroduction` in `com.apple.Preferences` doesn't stop the card on iOS 26.5.
- A line height on a text field pushes typed text below its cursor on iOS, also in the chat's message box. The fields use `text-[1rem]`, which sets the size without one.
- The chat's message box doesn't grow or shrink by itself when the text size changes while it's open. The app gives it a new key for each text size, so it starts over with the same draft.
- A simulator booted without the Simulator app thinks a hardware keyboard is connected and hides the on-screen one. Run `xcrun simctl spawn "$SIM" defaults write com.apple.keyboard.preferences AutomaticMinimizationEnabled -bool NO` and reopen the app.
- A pasted pairing link, with its code and the PC's address, is on screen for a couple of video frames before the app clears the field. Cut those frames before you share a recording.
- The harness pastes pairing links through the simulator's pasteboard (`simctl pbcopy`), so no link or code appears in Maestro's logs. Don't type them with `inputText`.
- The app shows the name the PC's server reports, which is the computer's own name. On any computer not named `fabs-e2e`, the harness stops before the app starts, so a real name never reaches a screenshot. Don't rename your Mac: start the server with a scratch `bun --preload` script that makes `os.hostname()` return `fabs-e2e`.
- The simulator keeps JavaScript timers running while the app is in the background, so `background.yaml` can pass on the app's own retry even if reconnecting on return were broken. Check coming back from the background on a real iPhone.
- The app counts as remote only because it uses a Tailscale name. Pointing it at `127.0.0.1` or `localhost` makes the server treat it as the PC's owner, and the checks prove nothing.
- Bot turns come from the stand-in `claude`. A message ending in `[work]` finishes with a reply, and one ending in `[ask]` asks a question. Each turn takes 10 s, so `Working on it` stays long enough to see. The chat flows add `[now]` (an instant `Reply N`), `[markdown]`, `[slow]`, `[approve]`, `[file]`, `[multi]`, `[other]`, `[relay]`, `[cards]` and `[limit]` (a usage limit that resets in two hours).
- Every new bot opens its chat with a question. Any message sent to the chat, including the harness's `say`, closes open questions, so only `Chief of Staff` and the trip planner still have theirs when the chat flows start. While a question is open, text typed into an empty message box answers it instead of sending a message, like the web app.
- A bot that asked a question has the status `Waiting for your answer`, and the row shows that instead of `Waiting for you in …` until it is answered.
- A new message while a bot works stops that turn and starts a new one with the message, so flows don't need to wait for a reply before sending the next one.
- The photo picker, the share sheet and the copy menu are system screens. If iOS changes their labels (`Photo, …`, `Add`, `Save to Files`, `Copy`), fix those steps first. They run last among the chat flows (copy, photos, then files), so a first run still shows every other chat screen. The copy and picker taps are optional because `checks.txt` records whether the text reached the clipboard and the photo reached the PC; the share sheet has no such check, so its steps aren't optional and run last.
- The chat's server-side checks (`check-sent`, `check-read`, `check-photo`, `check-stopped`, `check-clipboard`, `wait-reply`) write a FAIL line to `checks.txt` and let the flow go on; the run fails at the end. Steps that set something up, such as `decide`, still stop the run.
- On a PC without a Mac, `bun docs/feat/ios-chat/api-check.ts` checks the calls the chat makes against your own server: start one with `FABS_HOST=127.0.0.1`, your own `FABS_PORT`, scratch `FABS_DATA_DIR`, `FABS_WORK_ROOT` and `CLAUDE_CONFIG_DIR`, `mobile/e2e/stand-ins` first on `PATH`, `FABS_E2E_TAILNET_NAME`, `FABS_E2E_TAILNET_IP` and `FABS_E2E_WORK_MS=1500`, then pass the port as `FABS_CHECK_PORT` and the same scratch work folder as `FABS_CHECK_WORK_ROOT`. The script asks the server for its work folder first and stops before changing anything if it isn't that one. Start each run on an empty data folder.
- `bun docs/feat/ios-new-bot/api-check.ts` runs the app's own pairing, connection and new-bot code against a server it starts itself, with stand-ins for the iPhone's modules. It also covers what the simulator run can't force: a lost answer (also while the live connection has gone silent), the PC dropping before the bot is made, before its chat opens and before the first message, a PC that says no or is off, and disconnecting or pairing with a second PC while a bot is being made. It uses port 4937, or the one in `FABS_CHECK_PORT`, and the port after it.
- A bot made from `Engineer` uses Codex, which the harness has no stand-in for. Its chat opens and asks the first question, but don't send it a message there.
- The server answers `500` to `POST /api/threads` when a bot's thread already exists. Seed each bot's chat once.
- On this Linux PC the harness can't run. Don't try to run the server on 4800 or any port the real Fabs Bot uses.
