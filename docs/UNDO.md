# The saved copies behind undo

`electron/undo` keeps a copy of a file before an AI changes it, in any folder, with or without Git. The app talks to the store through `openUndoCopies` (`copies.ts`); what it takes and answers is in `types.ts`. `messages.ts` puts the looks around each message and the copies before each step, and is what the window asks. The window is `src/components/changes/UndoDialog.tsx`, and all its calls are in `undoCalls.ts` beside it.

## How it works

- **Where:** one folder in Nightport's own data, never in a project. Versions are squeezed and encrypted into pack files (AES-256-GCM); `undo.db` keeps what lies where. File names are in that list as plain text, contents never are.
- **Key:** `undo` in the app's key store (`key.ts`, `secrets.ts`). Without a safe place for it there are no copies. On Linux that includes a key that would be sealed under Chromium's public password. A key that can't be read right now is never replaced.
- **Looks:** a look compares size and times with the last look and reads only what changed. It runs around each message, and before a command where looks take 300 ms or less.
- **Threads:** the store has a thread of its own (`undo-worker.ts`). Four more touch the project's disk (`hands-worker.cjs`), each with a time limit.
- **Limits:** 30 days and 5 GB for all folders together, the oldest turns first. Both can be set (see Settings below). The newest message of each folder that changed something stays whatever the limits say, so it can always be undone.

## Nightport's own data

Nothing in it is ever copied, listed or written: the data folder, the accounts' folders and the store itself (`never` in `main.ts`). The check is in `hands-worker.cjs` (`own`, `isOwn`), right where the disk is touched, by where a place really is and by the folder's id. So another case, a short name, a trailing dot, a link, or a network path to this PC makes no difference, and a folder that is moved behind a link later counts too.

- **The project is such a folder or lies in one:** every call answers with the problem `own`. The chat and the Undo window each say so in one sentence, and the window offers no point, Claude's own ones neither (`chats:rewind` refuses too). Copies of it from before go.
- **Such a folder lies in the project:** the rest has copies. The folder is in `notKept` as `secret`, so a question about deleting what is around it never promises all.
- **A step names a file there:** `secret`, no copy. An undo leaves it as it is (`cannot`, `secret`), also when an older list names it.
- `except` is for a test run only, which has its projects' copies and its vault in the data folder.

## Around a message

`messages.ts`, for Claude, Codex and Gemini. Chats on a key or a local model change no files and get no looks; neither do the assistant and a huddle's guests.

- **First copy:** when a folder is added. A folder from before gets it at its next message, and so does a chat's own copy of a project. A first copy that was cut off goes on with the next message (`ready` in `store.ts` knows).
- **Waiting for it:** the message waits, 60 seconds at most, with the progress above the message box. "Start without" sends it at once; the copy goes on.
- **Before and after:** `turnStart` before the AI gets the message (15 seconds at most), `turnEnd` when it is done, stopped or closed. A turn is labelled with its message's number only; the words come from the chat.
- **No copy:** the message goes out all the same. The chat says why in one line, and not again with each message while the reason stays the same. A folder that was too slow twice in a row is left out until the next start.
- **Turns the AI begins by itself** get a look too, but nothing waits for it: what it did in the first moments may be missing.
- **For a window:** `undo:messages` and `undo:files` give a chat's messages and the files of one, `undo:changed` says that a list is ready or that an undo moved files. File names are as they are: what shows them hides them in recording mode.

Not on any list: what a background job changes after the AI's answer is over. What you change yourself while an AI works is, with `sure: false`.

## Before each step

`steps.ts` says what a step needs: a file tool gets a copy of the files it names, before and after, and a command gets one more look before it. So a file that is made in one step and deleted in the next has its last copy. A step waits 15 seconds at most; without its copy it goes on, and the chat says so once. Other MCP tools are only covered by the looks around the message.

- **Claude:** the hooks in `electron/subscriptions/claude.ts`, for its subagents too.
- **ChatGPT (Codex):** a hook of ours before `apply_patch` and each command (`electron/subscriptions/codex-hook.ts`). Codex runs `step-hook.cjs` with the system's Node, which asks Nightport over the same pipe as the chat's tools, with a key that is good for this one thing. Node is named by its full path, never one that lies in the project. Only files the chat may change are copied, and always as seen from the chat's own folder. The hook travels on Codex's command line: the person's `config.toml` is never written, and a hook of their own stays as trusted or untrusted as it was. Codex passes over an untrusted hook without a word, so Nightport asks Codex for its list of hooks first and trusts exactly ours, by its hash. Starting the hook adds about 0.25 s to each step (middle of 6, 1 January 2027, on a busy PC).
- **Gemini (agy):** it asks before each step, and gets its answer when the copy is there (`copyBefore` in `antigravity.ts`).
- **When an AI doesn't wait:** each step that was done is looked for among those that were asked about, by its command or its files. When one isn't there, the chat says once that undo uses the copy from before each message, and that what was made and deleted again within a message may be gone. That happens when Node isn't there, when Codex has no such hooks, refuses ours or takes over 30 seconds to list them (it is asked again at the next message), or when agy does a step without asking.

A file that a file tool made and something deleted again in the same message is on the message's list as deleted (`lost` in the table `changes`). Going back to before the message leaves it away, as it was, but asks (`ask`, `made`): a yes puts its last version back. What a command made and took away again itself isn't kept track of: every build does that.

## Two chats in one folder

- **What a file tool changed** belongs to the chat that said so. Undo of one chat leaves the other's files alone.
- **What a command changed** while both were at work can't be told apart. It is on both lists, and undo asks and names the other chat.
- **The same file, one after the other:** undo of the first asks, because the second changed it since.
- **A chat that works without copies** (its folder was too slow, say) is noted as being there (`beside` in `store.ts`), so that the other chat's undo asks about what may be its doing. That note is on no list and can't be undone.

## Before your yes

A question of an AI says whether Undo could take the step back. `undo:canUndo` answers from what the store holds at that moment (`canUndo` in `messages.ts`), never from what a step of that kind usually leaves. For Claude and Gemini the copy is made before the question comes, so it is there when the card asks. ChatGPT asks no questions.

- **A file tool:** `yes` when its files have a copy, or aren't there yet. Otherwise `no`.
- **A command that only deletes named places** (`deleteTargets`): `kept` looks at each of them. `yes`, `part` or `no` by what has a copy.
- **Any other command:** `some files`. It can do anything, so the card promises the project's files that have a copy and no more.
- **No store, no turn, or it can't be told:** `no copies`. Steps that touch no files: `not files`. Neither ever reads as a yes.

Only the desktop asks. A phone says that it can't tell from there.

## Undo

A turn is a message, or an undo. `UndoMessages` only ever takes turns of the chat that asks, and not while that chat is at work.

- **One message:** `plan` and `undo`, with `only` for some of its files.
- **Back to a point:** `planTo` and `undoTo` take that message and every later one of the same chat as one undo. Each file goes from what it is now to what it was before the first of them. Undos in between count as steps of the same way.
- **Questions:** `also` names the files that got a yes. Everything else that asks stays as it is.
- **Bring it back:** an undo is a turn of its own, so `bringBack` is the undo of that. `undone` is worked out file by file: a message is undone when all its files that had a copy are back.
- **Cut off:** `finish` does the rest of a `halfway` undo, with the files that were chosen then.
- **What no undo reaches** (`beyond.ts`): sentences about what the chat's steps sent, changed online or changed on the computer, and that its commands may have changed things outside the folder. Only from the steps themselves.
- Each undo leaves one line in the chat with up to five names.

The window lists the messages that changed files and still stand. Beside them are the points from before there was a store: those of a chat's own copy (also made before a discard and a merge), and the ones Claude keeps itself, for messages that have no turn. Those last ones only know what Claude's file tools changed, and can't be brought back; the window says so. On a phone see below.

How long a message waits, with 7 KB files, 31 December 2026 on the PC below (`node tests/qa/undo-store/messages.mjs`):

| Files in the folder | First message, with the first copy | Each message | The look after it | First message after a start |
|---|---|---|---|---|
| 100 | 0.12 s | 7 ms | 3 ms | 0.07 s |
| 10,000 | 1.2 s | 0.07 s | 0.07 s | 0.18 s |
| 100,000 | 12 to 13 s | 0.6 s | 0.6 s | 1.0 s |

## Under the last answer, without Git

Where `git:status` says that a folder has no history (or the PC no Git), the part under the last answer goes by the copies: **Keep changes**, **Undo**, **See it large** for a page, and the number of files. With Git it goes by Git, as before. `undo:answer` (`answer` in `messages.ts`) says what stands, `src/components/changes/answerCopies.ts` shows it.

- **Which files:** those the turns of that one message changed, by the same plan as its undo. What was undone, or put back by hand, isn't counted. Neither is what was made and deleted again.
- **Undo** opens the window at that message. It is not there when no file of the answer has a copy; a sentence says why.
- **Keep** only means "I have looked". The line goes, and nothing else: no commit, and the copies stay as long as any. It is kept per chat in the window's own storage, by message and turn, so an answer that goes on by itself is new again.
- **See what changed** (`undo:lines`, `CopiesChanges.tsx`) compares the copy from before with the one from after. A file that was changed by hand later shows what the answer did, not what is there now.
- **Another chat** at work in the folder: what its file tools did is not counted here. What a command did can't be told apart, so it is counted, and the line names the other chat.
- **No copies** from before the answer: one sentence says so, when a step surely wrote a file.

## What is promised, and when

`undo:promise` (`promise` in `messages.ts`) says `ready`, `big` or `not yet` for the folder of a chat. `ready` comes from the store itself (`standing`), only when the folder's first copy went to its end. While one is made, after one that was cut off, for a folder that is too slow, or when it can't be told: `not yet`, and a new chat says nothing at all. The same for an AI that only reads, and for chats without a project. First start says that a copy is made, never that it is there.

## Settings

Settings, Storage and backup, "Saved copies for undo" (`src/settings/pages/SavedCopies.tsx`, `undo:space`, `undo:setLimits`, `undo:forget`, `undo:freeBig`). The setting is `undoKeep` (`keep.ts`); it stays on this computer and is in no backup.

- **Other limits** hold at once. Smaller ones ask first.
- **Delete** for one project or for all. It is refused while an AI is at work there. The next message in the folder makes a new first copy.
- **Deleted big files** keep their second name in the store, so their room isn't free. "Free the room" lets go of those.
- **A removed project** loses its copies at once, its chats' own copies too; an archived chat loses those of its own copy. What was left because Nightport ended too early goes at the tidy five minutes after the next start (`goneFolders` in `repo.ts`). A folder that another project still uses, also by another name, keeps them.
- **Nothing stays** means the list too: after each deletion `undo.db` is written anew (`VACUUM`, its journal cut to nothing), because free pages would still hold file names.

## From a phone

`electron/link/phone-undo.ts`; the calls are in `docs/contracts.md`, `undo`. It needs "Answer from anywhere" for that phone, at home too: it writes files. Looking doesn't.

- **The same request twice:** each has an id, and the same id gives the first answer again. When nobody remembers it, the mark `seen` no longer fits and nothing happens.
- **Changed since:** `seen` covers the plan and when each of its files was last written. When it doesn't fit, the PC does nothing and the phone reads the list again.
- **Private files** (`isPhoneSecretPath`, and those the app keeps closed) are counted, never named, and can't get a yes from there. The line in the chat doesn't name them either, as a phone reads it.
- No full path ever goes to the phone.
- **Files outside the project's folder** stay as they are, whatever the phone says yes to: also through a link, `..` or from another drive. The store itself leaves them (`inside`), by the real place each file had when it was noted, and a plan from a store that wasn't told so stops everything. The phone hears that such a file can only be undone on the computer. There, nothing changes: the PC undoes it like any other, with its full path on the screen.
- **What is left then:** the message counts as not undone, so the PC offers it again. An undo that was cut off and has such a file left goes on as an undo that was cut off, with only that file. An undo taken back from a phone is offered on the PC until all of it is back. The phone shows neither when only such files are left (`onComputer`), and says so.
- **A chat that was archived**, or whose project was removed, is closed to a phone in every call by its number (`closed` in `electron/link/core.ts`), except stopping its AI and deleting it.

## What has no copy, and is named

| Why | What |
|---|---|
| `secret` | .env files, keys and sign-ins, and Nightport's own data: never opened |
| `online` | Files that are only in the cloud: opening one would download it |
| `big` | Over 100 MB and written over in place, on another drive, or in a cloud folder. Otherwise such a file gets a second name in the store (a hard link), which covers deleting and replacing it |
| `open`, `closed` | Another program or the system keeps it shut. Tried again at each look |
| `slow` | The disk took over 5 s for an answer, or the look over 20 s. Tried again |
| `full` | Under 500 MB would be left on the store's drive. Tried again |
| `whole` | The folder holds more than the limit: only what a file tool opens is copied |
| `again`, `git` | node_modules and the like, `.git` |
| `link` | What is behind a link. Where the link leads is kept, so the link itself comes back |

The window leaves `.git` off its list: nobody can do anything with that line.

Not seen at all: what a command changes outside the folder.

## Rules that must hold

- A file is deleted by an undo only when a look saw that it was not there before. `listed` in the table `dirs` is for that: a folder nobody could look into has files of unknown age, not new ones.
- What is there now gets a copy before undo writes over it. What can't get one is only replaced on a yes.
- Right before each write, delete or link, the thread looks again (`stands` in `hands-worker.cjs`): the folder is still the place that was noted, and the file is still the one the plan saw. Otherwise it stays as it is, and undo says `link` or `changed`.
- Undo writes its plan to the disk before the first file. After a power cut the turn is `halfway`, and can be finished or taken back.
- A change nobody claimed belongs to every chat that was at work around it, and undo asks.
- Your own edits while an AI works in the folder can't be told from a command's. Such a change has `sure: false`.

## Links, second names, and things in the way

The store notes the real place of a file, never the way to it.

- **A link where a folder was:** the files that were in the folder are listed as deleted, and the link as made. Undo asks about the link (`ask`, `link`). A yes to it is also one to the files in its place; without it they stay as they are. The link goes, what is behind it is never touched. The same holds when the whole project folder became a link.
- **A folder moved, with a link in its old place:** the files at the new place wait for the same yes.
- **A link somebody made after the turn:** `cannot`, `link`. Undo goes neither around it nor through it.
- **A tool that writes through a link:** the file it leads to is noted, also outside the project, and so is the link, in case the tool puts a file there instead. A link by a secret name, or one into Nightport's own data, gives no copy.
- **A file with more than one name (hard links):** undo never writes into it. It takes this name away and makes a new file, so the other names keep their text. That also keeps the store's own second names of big files good. The price: two names that belonged together before the turn are two files after the undo.
- **Read-only files:** the mark is lifted for the writing and set again. A read-only file that was deleted comes back without it.
- **A folder where a file has to come back:** goes when it holds only empty folders. With anything else in it the file is `cannot`, `taken`.
- **On Windows** a link to a folder comes back as a junction when its target is a full path, which needs no rights. A link to a file needs the right to make links; without it undo says `closed`.

Limits: between the last look at a file and the write there are microseconds in which another program could still swap it. A hard link to a secret file under an ordinary name can't be told from an ordinary file.

## Online files

Node doesn't show Windows' mark for them. It does show how much room a file takes: a file of 512 bytes or more with 0 blocks is not on this PC. Smaller files always look like that, so in a cloud folder Windows is asked about those (PowerShell, about half a second, and only for new ones). Tested with real placeholders made through Windows' Cloud Files API (`tests/fixtures/undo`). On a Mac, 0 blocks counts as online at any size: not tried on one. Linux has no such rule.

## Measured

`node tests/qa/undo-store/measure.mjs 100000 electron`, 31 December 2026, Ryzen 9 9950X3D, NVMe, with the processor at 70 to 90% from other programs (Unreal, an Android emulator, other tests). The Electron column is from after the checks for links, the Node one from before them:

| 100,000 files, 785 MB | In Electron 45.3.3 | In Node 24.15 |
|---|---|---|
| First copy | 19.4 s | 15.5 s |
| Look, nothing changed (middle of 7) | 0.83 s | 0.82 s |
| Look, 5 files changed | 0.83 s | 0.93 s |
| First look after a start | 1.2 s | 1.4 s |
| Undo of 1,000 deleted or changed files | 3.6 s | 3.8 s |

The files had just been written, so Windows still had them in memory. A cold disk is slower and was not measured.

`tests/qa/undo-store/full-disk.cjs` runs the store into a disk that is really full, in Linux.

`tests/qa/undo-store/linux.sh` runs all undo tests that need no window on Linux, in WSL.

On a Mac (not run yet), in a copy of this branch with its packages installed:

```
npx vitest run tests/unit/undo-store.test.ts tests/unit/undo-copies.test.ts tests/unit/undo-messages.test.ts tests/unit/undo-steps.test.ts tests/unit/undo-never.test.ts tests/unit/link-phone-undo.test.ts
node tests/qa/undo-store/measure.mjs 10000
NIGHTPORT_EDITION=public npx electron-forge package
npx playwright test tests/e2e/undo-copies.spec.ts tests/e2e/undo-messages.spec.ts tests/e2e/undo-window.spec.ts
```

The last two open windows and ask the Mac's keychain for a place for the key, so somebody has to be signed in at its screen.
