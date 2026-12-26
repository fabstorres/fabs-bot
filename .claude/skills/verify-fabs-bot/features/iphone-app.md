# iPhone app

The iPhone app in `mobile/` is a client for one PC. On first launch it opens on a connect screen with no account: the user scans the pairing code from This PC, or pastes the pairing link, and lands on the list of bots and group chats. The list shows each bot's shape, name, label, last message, unread and needs-you marks, and what the bot is doing, and it updates live. A round button opens a sheet that names the PC, says whether it is connected, and disconnects this iPhone. When the PC stops answering, the last list stays on screen under an offline note. When the PC removes the iPhone, the app goes back to the connect screen and says so.

## Sub-features

- `app-connect` opens on `Fabs Bot`, one line of text and `Connect to your PC`, with `Paste a link instead` under it. At accessibility text sizes the shapes around the title are hidden. At the largest sizes the screen scrolls, the title and button labels stay centred, and no text runs under the clock or behind a button.
- `app-scan` opens the camera with `Point the camera at the pairing code` and a `Close` button.
- `app-bad-code` says in plain words when a code is expired or used, when the PC can't be reached (and that Tailscale must be on), when a link points outside Tailscale, and when a code isn't from Fabs Bot.
- `app-pair` redeems the code through `POST /pair`, keeps the token in the Keychain, and shows `App on iPhone` in Paired devices.
- `app-list` lists bots and groups by recency with unread and needs-you marks, the bot's label as a chip, and long names and large text sizes that still fit. At accessibility text sizes a row puts the name on up to two lines with the time under it, and leaves the label out. A text size change shows at once in the open app, without a relaunch. The harness sets the default `large` size before the flow, so the first change always changes the screen. When the screenshot doesn't change, the harness writes a FAIL line to `checks.txt`, finishes the flow, and fails the run at the end. A changed screenshot doesn't prove the text grew, so check that in the pictures.
- `app-live` shows `Working on it`, then `Unread` and the reply, then `Needs you`, and renames, as they happen on the PC.
- `app-search` filters by name, label, role and last message, and says `Nothing matches "<text>".`
- `app-pc` opens the PC sheet with `Connected, all quiet` or `Connected, N bots working`, and `Disconnect this iPhone`. At the largest text sizes the sheet scrolls to the button.
- `app-offline` shows `Can't reach <PC>` and `Showing the last list` over the kept list, and clears it once the PC answers again. Opened while the PC is off, the app shows `Can't reach <PC>` within a few seconds instead of waiting forever. Without a network the note says `This iPhone is offline`, and the app keeps trying, with longer and longer pauses of up to 30 seconds. When iOS reports the network back it tries at once; otherwise the next try connects. The network state only picks the wording and never stops a try.
- `app-resume` reconnects after a relaunch and after coming back from the background, without pairing again.
- `app-disconnect` forgets the PC on the iPhone and removes the device on the PC. Removing the device is best effort, so disconnecting offline still works. If the Keychain can't delete the saved connection, the app says `Couldn't disconnect`, that the iPhone is still paired with the PC, and offers `Try Again`. It stays paired and reconnects. The simulator can't make the Keychain fail, so check that case in code.
- `app-removed` goes back to the connect screen with `This iPhone was removed on your PC` when the PC removes it.
- `app-empty` says `No bots yet` when the PC has no bots.
- `app-links` starts the app on the first screen, the list or the connect screen, for any `fabsbot://` link. While the app runs, a link leaves the open screen as it is, also with the PC sheet or the camera open.
- `app-network` lets plain HTTP reach Tailscale names (`*.ts.net`) and Tailscale addresses (`100.64.0.0/10`) only. The app refuses any other plain-HTTP link before it sends anything, and iOS refuses the rest.

## How to get to it (user POV)

- First launch of the app on an iPhone, then `Connect to your PC` (camera) or `Paste a link instead`.
- On the PC, Settings → This PC → `Pair a device` shows the code and link the app takes.
- The round PC button at the top left of the list, and the round search button at the top right.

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
- **Empty list** (`empty-list.yaml`). With every bot deleted, the list says `No bots yet`. Shot `12-empty`.
- **Removed on the PC** (`device-removed.yaml`). The harness removes every device: the app goes back to the connect screen with `removed on your PC`. Shot `13-removed`.

## Gotchas

- The simulator build is signed locally, ad hoc and without a team (`CODE_SIGN_IDENTITY=-`). Built with `CODE_SIGNING_ALLOWED=NO`, the app gets no simulated entitlements, the Keychain answers `-34018`, and pairing ends with `This iPhone couldn't save the connection`.
- A text size change only shows where React redraws something below the native screen. Each clone of a react-native-screens screen marks itself for layout without telling its parent, so the text's own re-measure stops there. The app puts the text size into the stack's `contentStyle`, which redraws every screen. A change above the `Stack` only works when the same commit also redraws the screen, such as the one-time catch-up of the screen's native size. That's why it worked once on the connect screen and never on the list.
- The first time the keyboard opens, the simulator covers it with the slide-to-type intro. `bad-codes.yaml` taps its `Continue` when it's there, so shots show the keys. Setting `DidShowContinuousPathIntroduction` in `com.apple.Preferences` doesn't stop the card on iOS 26.5.
- A line height on a single-line text field pushes typed text below its cursor on iOS. The fields use `text-[1rem]`, which sets the size without one.
- A pasted pairing link, with its code and the PC's address, is on screen for a couple of video frames before the app clears the field. Cut those frames before you share a recording.
- The harness pastes pairing links through the simulator's pasteboard (`simctl pbcopy`), so no link or code appears in Maestro's logs. Don't type them with `inputText`.
- The app shows the name the PC's server reports, which is the computer's own name. On any computer not named `fabs-e2e`, the harness stops before the app starts, so a real name never reaches a screenshot. Don't rename your Mac: start the server with a scratch `bun --preload` script that makes `os.hostname()` return `fabs-e2e`.
- The simulator keeps JavaScript timers running while the app is in the background, so `background.yaml` can pass on the app's own retry even if reconnecting on return were broken. Check coming back from the background on a real iPhone.
- The app counts as remote only because it uses a Tailscale name. Pointing it at `127.0.0.1` or `localhost` makes the server treat it as the PC's owner, and the checks prove nothing.
- Bot turns come from the stand-in `claude`. A message ending in `[work]` finishes with a reply, and one ending in `[ask]` asks a question. Each turn takes 10 s, so `Working on it` stays long enough to see.
- The server answers `500` to `POST /api/threads` when a bot's thread already exists. Seed each bot's chat once.
- On this Linux PC the harness can't run. Don't try to run the server on 4800 or any port the real Fabs Bot uses.
