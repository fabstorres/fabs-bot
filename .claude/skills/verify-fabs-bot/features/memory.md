# Bot memory

Every bot keeps its memory in plain files it reads and edits itself: a user profile shared by all bots (`shared/USER.md` in the work root), its own durable memory (`MEMORY.md` in its desk folder), and daily notes (`notes/YYYY-MM-DD.md`). The files exist from the moment a bot is created, show up in the desk's files, and editing them never changes the bot's cached prompt.

## Sub-features

- `memory.layout`: launch creates `shared/USER.md`; every bot's desk has `MEMORY.md` and an empty `notes/` folder, and existing content is never overwritten.
- `memory.write`: asked in chat, a bot records a lasting preference in `MEMORY.md`, today's note in `notes/`, and facts about the user in `shared/USER.md`.
- `memory.desk`: `MEMORY.md` and `notes/` appear in `Desk files`; both open cleanly in the viewer.
- `memory.cache`: turns that write memory files show no `break` in `$C usage`.

## How to get to it (user POV)

- Chat with a bot and ask it to remember something.
- Open the bot's desk from the header pill and browse `Desk files`.

## Driving it with control-fabs

Preconditions: baseline state.

- Layout: after `$C seed`, `$C paths` → `ls <workRoot>/shared <workRoot>/chief` lists `USER.md`, `MEMORY.md` and `notes`.
- Write: open `"Bot Chief"`, send "Please remember this durably: I prefer release notes as a short bulleted list. Write it into your MEMORY.md, and also add today's note in notes/<today>.md saying I asked for this.", then `$C wait <threadId> --for idle`. `cat <workRoot>/chief/MEMORY.md <workRoot>/chief/notes/<today>.md` shows both entries. A follow-up asking it to add a fact about you to the shared `USER.md` lands in `<workRoot>/shared/USER.md`.
- Desk: `$C browser click --role button --name "Open desk"`, then `$C browser snapshot --role group --name "Desk files"` lists `"Folder notes"` and `"File MEMORY.md"`. Click `"File MEMORY.md"` → `--role dialog --name "MEMORY.md"` renders the Markdown. Click `"Folder notes"` → `"File <today>.md"` opens the same way.
- Cache: `$C usage --thread <threadId>` shows one prefix hash for every turn and `0 cache breaks`.

## Gotchas

- The greeting card absorbs the first message as its `Something else` answer; that still counts as a normal turn.
- Bots stamp entries with the PC user's name, so check screenshots of the viewer before sharing them.
