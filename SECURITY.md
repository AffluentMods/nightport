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
  Antigravity checks its own sign-in with the first message. Signing in happens in that program's
  own window and your browser.
- These chats can edit files and run commands, and new ones start in **Auto**. Choose Ask first
  under the message box for tighter limits (Claude also has Accept edits and Plan only).
- In Ask first, Claude asks on a card before it changes a file or runs a command that could change
  something, unless you allowed it. Accept edits lets it change files without a card.
- In Ask first, Gemini runs commands without a card, and Nightport doesn't check where a command
  writes. It edits files inside the project's parent folder on its own, and asks on a card before
  its file tools write anywhere else.
- Codex can't ask on a card, so in Ask first it works in its own sandbox: it writes only in the
  project's parent folder and temporary folders. That sandbox limits where it writes, not what it
  sends over the network.
- All three also save files without asking in the chat's own folder and, for a chat in a sidebar
  folder, in that folder's shared folder.
- All three can search your other chats (with any model, in any project you haven't put away) and your
  notes without asking, and can write or change one of your skills, which later chats use; the version
  before is kept. What they find goes to their own provider.
- In Auto, Nightport answers most cards yes for you, and Codex has no sandbox. A few cards still
  wait for you, such as a change to your About me or Rules, a huddle a chat asks for, and the first
  use of your phone, your browser or a tool server you added. Codex can change About me and Rules
  with its own file tools without a card; Nightport keeps the version before in the `.history` folder.
- **Full auto** also stops asking about your browser and tool servers. It still asks before what it can
  tell deletes, publishes, pays or sends a file, and on mail, money and sign-in pages. That comes from
  fixed rules that read the command, the tool or the button by name, never from a model. They miss what a
  script does inside, so keep Full auto for work you could undo. Codex and Antigravity run their own
  commands without asking there, deletes included.
- Deny rules and the files no model may read are refused in every mode when Claude or Antigravity
  opens or changes a file with its own file tools. A text search by Antigravity can still show lines
  from a file that is kept from it by its name alone (`**/.env`). A shell command can get round these
  rules, and Codex reads your disk without them, so keep what it must not see out of its reach.
- Whatever these programs read is sent to their own provider under your own plan and that
  provider's terms.

**Chats that work together**

- With each message you send to the chat that leads a project, the start of the last answer of up to six
  of the project's other chats goes along, to the lead's provider. It is marked as news from other chats,
  never as your words, and leading allows a chat nothing new. What a model on your own computer or network
  wrote isn't passed on to a lead at a company; that lead hears only that there is a new answer.
- What one chat sends another, and what models say in a huddle, is marked the same way.
- A workspace setup changes nothing until you press Apply, never replaces a file you have, and can be
  taken back.
- Project checks run your project's own scripts, with your rights. Nightport shows the exact commands and
  asks each time, and starts nothing if a script changed since you looked. A script can still change files
  or use the network, so only run them in projects you trust.

**The terminal and your browser**

- The terminal under a chat is a normal shell with your rights. Only you can type in it: chats, your phone
  and linked computers have no way in.
- The browser extension is off until you pair it. Chats then work in a tab group of their own and ask
  before they open or act on a site you haven't listed. In Ask first and Full auto, mail, money and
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
- A paired phone can read and drive your chats and huddles, and start new ones, which can run
  commands on your computer as they do from the desktop. It can open files in a chat's project folder
  (files that look like secrets are refused), see the Brain with excerpts of your notes, ask the
  Brain's assistant on your key, and change a chat's model.
- It can see your connections' names and addresses, but never a key. It can't change keys,
  connections, read rules, project access or how much a chat may do without asking, and it can't pair
  another phone. So pair only phones you trust, and remove a lost one at once.
- Limits on calls, uploads, connections and streams protect the desktop from a misbehaving phone.

**Nothing else**

- Nightport has no analytics, telemetry or crash reporting, and needs no account. Its only server,
  besides the website, is the optional account and relay, which isn't open yet and will be free. The
  relay carries only end-to-end encrypted data between your phone and your computer.
- The update check fetches one signed file from the downloads site and verifies every download
  before it runs.
