# Security

## Reporting a problem

Please report security problems privately through GitHub's "Report a vulnerability" button on
this repository's Security tab, not in a public issue. Include what you found, how to reproduce
it, and the Nightport version. If you can't use GitHub, email contact@affluentlabs.dev. You'll get
an answer as soon as it has been looked at.

## How Nightport handles your data

**Claude Code, Codex and Antigravity**

- Nightport doesn't include these programs. It runs the copies you installed, found where your
  terminal would find them, and never reads the files that hold their sign-in tokens. It looks in
  their settings files (such as `~/.claude.json` and `~/.codex/config.toml`) only to see whether
  Nightport's tools are linked there. It asks Claude Code and Codex whether they are signed in;
  Antigravity checks its own sign-in with the first message. When you press Sign in, Nightport starts that
  program without a window, the program opens your browser, and you sign in on its maker's page. If the page
  shows a code, you paste it and Nightport passes it on without keeping it. What the program prints is
  used to see how the sign-in went, then dropped. Afterwards Nightport sends the AI a short hello to see
  that it answers.
- These chats can edit files and run commands. In a new install, new ones start on **Asks first** with Claude,
  on **Stays in the folder** with ChatGPT, and on **Works without asking** with Gemini, which has no other
  choice. Where Nightport was installed before 2.0, they still start in **Auto**. Change it for each chat under
  the message box. Claude also has **Asks when it matters**, and Claude and ChatGPT have **Looks only**.
- On Asks first, Claude asks on a card before it changes a file or runs a command that could change
  something, unless you allowed it. Asks when it matters lets it change files without a card.
- Gemini runs commands without a card, and Nightport doesn't check where a command writes. It edits files
  inside the project's parent folder on its own, and asks on a card before its file tools write anywhere
  else.
- ChatGPT can't ask on a card. On Stays in the folder it works in Codex's own sandbox: it writes only in the
  project's parent folder, the chat's own folders and temporary folders. That sandbox limits where it writes,
  not what it sends over the network. **On Windows it doesn't stop deletes:** a command can still delete files
  outside the folder, wherever you could.
- On Looks only, ChatGPT changes and deletes nothing. On macOS and Linux it can run commands that only read.
  On Windows it gets no shell at all and reads files and git through Nightport's own tools, which keep files
  with secrets closed and need Node.js.
- When ChatGPT's own program refuses a step, the chat says that one was refused. It can't always tell for a
  change inside the folder. Set a ChatGPT chat to a choice that allows less while it is answering, and that
  answer is stopped.
- All three also save files without asking in the chat's own folder and, for a chat in a sidebar
  folder, in that folder's shared folder.
- All three can search your other chats (with any model, in any project you haven't put away) and your
  notes without asking, and can write or change one of your skills, which later chats use; the version
  before is kept. What they find goes to their own provider.
- In Auto, Nightport answers most cards yes for you, and Codex has no sandbox. A few cards still wait for you,
  such as a change to your About me or Rules, a talk with other AIs that a chat asks for, and the first use of
  your phone, your browser or a tool server you added. Codex can change About me and Rules with its own file
  tools without a card; Nightport keeps the version before in the `.history` folder.
- **Full auto** also stops asking about your browser and tool servers. It still asks before what it can
  tell deletes, publishes, pays or sends a file, and on mail, money and sign-in pages. That comes from
  fixed rules that read the command, the tool or the button by name, never from a model. They miss what a
  script does inside, so keep Full auto for work you could undo. Codex and Antigravity run their own
  commands without asking there, deletes included.
- Deny rules and the files no model may read are refused in every mode when Claude or Antigravity
  opens or changes a file with its own file tools. A text search by Antigravity can still show lines
  from a file that is kept from it by its name alone (`**/.env`). A shell command can get round these
  rules, and Codex reads your disk without them (not on Looks only on Windows), so keep what it must not
  see out of its reach.
- Whatever these programs read is sent to their own provider under your own plan and that
  provider's terms.

**Copies for undo**

- Nightport keeps copies of the files in a project before Claude Code, Codex or Antigravity changes them, so
  that you can take a message back. They lie in Nightport's own data folder, never in the project, for up
  to 30 days and 5 GB for all projects together. You can change both, and see and delete the copies, in Settings,
  Storage and backup. Removing a project deletes its copies.
- What is in the files is encrypted, with a key your operating system protects like the API keys. The list of
  file names is not. Without a safe place for the key there are no copies, and the chat says so.
- Files that hold keys or sign-ins by their name, and Nightport's own data, are never copied.
- An undo shows what it will do first. It asks about a file that you or another chat changed since, and it
  doesn't follow links. What a command changed outside the project, or sent over the network, it can't
  take back, and the app says that.
- A paired phone can undo too, but only if you turned on Answer from anywhere for it on the computer. It can't
  touch a file outside the project's folder that way, and files that may hold keys are counted, never named.

**A backup**

- A backup is one file that you save where you want. In it are your chats with their messages, notes, settings,
  the list of projects, teams and schedules, and your colors, text size and shortcuts. Never in it: keys,
  sign-ins, paired phones, what you allowed an AI for good, the files and pictures of chats, and your projects.
- The file is not encrypted, so anybody who has it can read your chats. Notes that look as if they hold a key
  are left out and named, but that is a guess by rules: a password written as a sentence can go along.
- Putting one back checks the whole file first and keeps what was there before. Full auto, schedules, tool
  servers and teams from it stay off until you turn them on again, unless they are on here already.

**The page beside a chat**

- Preview runs the page or app a chat made in a view of its own, with no way to call Nightport, no camera,
  no downloads and no new windows. It can't reach Nightport's own ports or the free AI.
- Such a page can use the internet, and it can read its project's web files: pages, scripts, styles, pictures
  and data such as JSON. Only run what you would also open in your browser.

**The free AI**

- Nothing is downloaded before you press the button. The program is Ollama, from its maker's releases, and it
  has to match the checksum published there. On Windows and macOS its maker's signature is checked before
  anything of it runs. On Linux there is only the checksum. Before each start Nightport checks that its files
  haven't changed since.
- It answers only to this computer, and what you write to it stays here.

**Chats that work together**

- With each message you send to the chat that leads a project, the start of the last answer of up to six
  of the project's other chats goes along, to the lead's provider. It is marked as news from other chats,
  never as your words, and leading allows a chat nothing new. What a model on your own computer or network
  wrote isn't passed on to a lead at a company; that lead hears only that there is a new answer.
- What one chat sends another, and what AIs say when they talk something over, is marked the same way.
- A workspace setup changes nothing until you press Apply, never replaces a file you have, and can be
  taken back.
- Project checks run your project's own scripts, with your rights. Nightport shows the exact commands and
  asks each time, and starts nothing if a script changed since you looked. A script can still change files
  or use the network, so only run them in projects you trust.

**The terminal and your browser**

- The terminal under a chat is a normal shell with your rights. Only you can type in it: chats, your phone
  and linked computers have no way in.
- The browser extension is off until you pair it. Chats then work in a tab group of their own and ask
  before they open or act on a site you haven't listed. On Asks first and Full auto, mail, money and
  sign-in pages ask every time, and so does sending a file.
- In Auto a chat asks once. Your yes then covers every page until the chat closes, mail, money and
  sign-in pages and files it sends there included. Closing its tab group stops it at once.

**API keys**

- Each key is encrypted before it is saved in Nightport's data folder. What unlocks it is
  protected by your operating system: Windows (DPAPI), the macOS Keychain, or a Linux keyring. On
  Linux without a keyring, Nightport refuses to store a key rather than keep it as plain text.
- A key is read when it is first needed, stays in the memory of Nightport's main process until
  Nightport closes, and goes only into that provider's request headers. It is never shown again,
  logged, or sent to your phone. Change or remove a key, and open chats stop using the old one from
  their next message on.
- A key only goes to the address it was entered for: changing a connection's address asks for
  the key again. A request that carries a key never follows a redirect.
- Plain `http://` only goes to addresses on your own computer or local network.
- When a provider returns an error to a chat on a model profile, its text is never shown or stored
  (a misconfigured proxy can echo a key in it); Nightport shows its own sentence instead. Speech to
  text, pictures and Create do show the provider's reason, with the key taken out.

**Your files**

- A chat on a model profile (an API key or Ollama) can't read your project until you turn on
  project access for it, and it asks first. Access is tied to that chat, its folder and its
  connection; changing any of them turns it off.
- Such a chat's tools are list, read and search, read only, inside that one folder. Links, short
  names and letter case are resolved before the check, so nothing outside the folder can be reached.
  Alternate data streams, device names and device paths are refused.
- For these chats, files that hold secrets by their name (`.env` files, private keys, `credentials.json`
  and the like) can't be read, listed or searched. Read rules in Settings, which you can see and
  change, keep out more.
- Claude Code, Codex and Antigravity chats read files with their own tools instead, as described
  above.
- Each reply on a model profile has limits: tool calls, bytes read, size of the provider's answer,
  and time.

**Your phone (Desktop link)**

- Off until you turn it on. HTTPS only, with a certificate made on your computer; the phone pins
  it from the QR code and accepts nothing else.
- The pairing code is good for 10 minutes and for one try. Each phone gets its own key; the
  desktop keeps only its hash. Removing a phone cuts it off at once.
- A paired phone can read and drive your chats and talks between AIs, and start new ones, which can run
  commands on your computer as they do from the desktop. It can open files in a chat's project folder
  (files that look like secrets are refused), see the map of your work with excerpts of your notes, ask its
  assistant on your key, and change a chat's model.
- It can see your connections' names and addresses, but never a key. It can't change keys,
  connections, read rules or project access, and it can't pair another phone. It can make
  a chat ask more often, never less, and it can put a Claude chat that only looks back to asking first. So
  pair only phones you trust, and remove a lost one at once.
- It can also rename, archive and delete a chat, switch it to another AI, and, where you allowed it to approve
  for you, commit a chat's changes. Away from home it says yes for you only if you turned that on for
  that phone on the computer.
- On the phone and on the computer, a command that isn't all on the screen has to be opened before a
  yes counts.
- Limits on calls, uploads, connections and streams protect the desktop from a misbehaving phone.

**Nothing else**

- Nightport has no analytics, telemetry or crash reporting, and needs no account. Its only server,
  besides the website, is the optional account and relay, which isn't open yet and will be free. The
  relay carries only end-to-end encrypted data between your phone and your computer.
- The update check fetches one signed file from the downloads site and verifies every download
  before it runs.
