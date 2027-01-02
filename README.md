<p align="center">
  <img src="assets/logo.png" alt="Nightport" width="96" height="96">
</p>

<h1 align="center">Nightport</h1>

<p align="center">
  <strong>Every model you use, in one desktop app, on the plans and keys you already have.</strong><br>
  Chat with Claude, ChatGPT, Gemini and AIs on your own computer side by side, then let them talk a question over.
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: GPL-3.0" src="https://img.shields.io/badge/license-GPL--3.0-blue"></a>
  <img alt="Windows, macOS, Linux" src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-informational">
  <img alt="Electron and TypeScript" src="https://img.shields.io/badge/built%20with-Electron%20%2B%20TypeScript-2f3241">
</p>

<p align="center">
  <img src="docs/screenshots/chat.png" alt="A Nightport chat with a code answer" width="900">
</p>

## Why Nightport

Most AI apps lock you into one provider, one account and one opinion. Nightport is a home for all
of them. It uses Claude Code, OpenAI's Codex CLI and Google's Antigravity CLI if you have them
installed, so the plans you already pay for work here as they are. Or bring your own API keys, or let
Nightport set up a free AI on your computer. Switch any chat to a different AI whenever you like. When a
question matters, don't settle for one answer: let several AIs **talk it over** and check each other's
work until they agree.

It runs on your machine, talks only to the providers you pick, and has no analytics or tracking. You
don't need an account. One will be needed only for the relay (not open yet), which lets your phone reach
your PC away from home. It will be free.

## Features

### One place to start

Nightport opens on **Home**: one box for what you want done, what is waiting for you, and the chats you were
in. **Needs you** lists every question from every chat. Each one says in plain words what the AI wants to do,
whether it can be undone and why it asks, with the exact command behind it. New here? Practice on made-up
files first: you ask for a change, look at it, keep it and take it back, with no AI connected.

If Nightport is new on your computer it starts in a simple view, and **More** in the sidebar shows the rest.
If you had it before 2.0, everything is shown as before.

### See what changed, and take it back

Nightport keeps a copy of your files before Claude, ChatGPT or Gemini changes them, in any folder, with or
without Git. **Undo to an earlier point** in a chat's menu shows what would go back before it does anything,
asks about files you changed since, and can itself be taken back. It works from your phone too, once you allow
that phone. The copies are encrypted, stay on your computer, and are kept for up to 30 days or 5 GB, or as long
as you set. Files that hold keys by their name are never copied, and undo can't
reach what a command changed outside the project's folder or sent over the internet. When something has no copy,
the app says so.

**Changes** tells you file by file what an AI did, with the code one press away. **Preview** shows the page or
app you are making beside the chat, and you can point at the part you want different.

### Team up: several AIs on one question or one job

- **Talk it over** (was Huddle). Two to six AIs answer your question in rounds and read each other's
  answers, until they agree or the time is up (30 minutes or 8 rounds, with more if you want it). You see who
  agrees and what is still open, and you can write to them or settle it yourself.
- **Split the work** (was Team, Hivemind and Crew). One chat leads: it splits the job, hands each part to a
  chat that is free, and checks what comes back. Two parts that name the same files never go out at once.
  Its chats are on Claude, ChatGPT or Gemini, since they have to change files.
- **Try it side by side** (was Compare). Each AI makes its own version of the same job in its own copy of a
  Git project, and you keep one.
- **Tell several chats** (was Broadcast). One message to as many chats as you tick.

<p align="center">
  <img src="docs/screenshots/huddle.png" alt="Three AIs talking a plan over until they agree" width="900">
</p>

### A page for each project

A project is a folder on your computer. Its page has what waits for you, what changed, its chats, files,
checks and team. One chat can lead a project: with each message you send it, it hears in a few lines
what the project's other chats finished, and it can ask them for more.

### Set up for the kind of work it is

Nightport sees whether a project is an app, a site, a server, a game, VR, AI or data work, and suggests
chats with the right jobs and what they need to know. You read every change before it is made, and a
setup can be taken back. **Checks** run the project's own type check, lint, tests and build, and
name what failed by file and line. For Unreal, Unity and Godot, the game's own engine compiles, validates
and tests it.

### Your own versions of an AI

Take Claude, ChatGPT, Gemini, the free AI or one on your own key, and give it a name, a shape, a color, how hard
it thinks and what it should always do: "Careful reviewer", say. Pick it by its name in any chat. What it may
do stays the choice of each chat. Put versions on your own keys that belong together in a group. These were
called model profiles and crews.

<p align="center">
  <img src="docs/screenshots/profiles.png" alt="Your own versions of an AI in Settings" width="900">
</p>

### Everything else

- **Any provider.** Claude Code, Codex and Antigravity with your own sign-in; Anthropic, OpenAI,
  Google Gemini, OpenRouter or any OpenAI-compatible server on your own keys; and Ollama running
  on your own machine.
- **A free AI on your computer.** Nightport downloads and sets one up for you (about 6 GB for the small one, on
  a computer with 8 GB of memory or more). It needs no account, and what you write to it stays on your
  computer. It answers and can read a project you let it see, but changes no files.
- **Your own sign-ins stay yours.** Nightport doesn't ship Claude Code, Codex or Antigravity and
  never sees your password or sign-in tokens. It runs the copies you installed, and their sign-in is
  their own. Press Sign in, finish in your browser, and Nightport says hello to the AI to see that it answers.
- **Claude Code, Codex and Antigravity chats build.** They edit files and run commands as they do in your
  terminal. In a new install, a new Claude chat asks first. ChatGPT can't ask: it stays in the folder your
  project is in, but on Windows its commands can still delete files outside it. Gemini works without asking.
  Claude and ChatGPT can also be set to only look. If you had Nightport before 2.0, new chats still start in
  Auto, which goes ahead without asking. Rules say which files Claude and Antigravity may not open.
  [SECURITY.md](SECURITY.md) has the details.
- **See and steer the work.** Chats have tabs, and two can share the window. Comment on the changed lines,
  commit them or open a pull request on GitHub. A chat can work in its own copy of a Git project. There is
  a terminal under every chat, which only you can type in.
- **Project access for API chats, only when you say so.** Turn it on for a chat on an API key or Ollama
  and it can list, read and search one project folder, read only. Private keys and files such as `.env`
  stay blocked, and what it reads goes only to that chat's provider.
- **Chats that work together.** A chat can ask another one something or hand it a task, and the answer
  comes back to the chat that asked. Switch a chat to another AI halfway and it carries on.
- **The Library.** What your AIs remember, your skills, the built-in guides, and a map of your projects, chats
  and notes (was the Brain). The notes are plain Markdown files in a folder you own, and your AIs can search them.
- **A backup you can put back.** One file with your chats, notes and settings, colors and shortcuts included.
  Keys, sign-ins, the files and pictures of chats and your projects themselves are never in it.
  It isn't encrypted, so keep it somewhere safe.
- **Keys that stay put.** API keys are encrypted with your operating system's secure storage
  (DPAPI on Windows, the macOS Keychain, libsecret on Linux). They never reach the app's window,
  its logs or its database, and only ever go to the provider you entered them for.
- **Built for real work.** Markdown and code with syntax highlighting, files and images in chats,
  search across every conversation, 36 skills to start with, tool servers (MCP), a browser extension,
  schedules and reminders, and a queue for messages you send while a model is still answering.
- **Your phone, too.** A free companion app pairs with the desktop over your own network or Tailscale,
  encrypted with a certificate pinned when you scan its QR code. It is on
  [Google Play](https://play.google.com/store/apps/details?id=com.affluentlabs.nightport). iOS is coming soon.

## Download

Installers for Windows, macOS 13 or later and Linux are at
[nightport.affluentlabs.dev](https://nightport.affluentlabs.dev/download). You can also build Nightport from
source.

Coming from 1.8? Your chats, projects, settings and shortcuts stay, each chat keeps what it may do, and the
terminal is the same. Search (Ctrl+K) finds pages and settings by their old names too.

## Build from source

You need Node.js 24 or later (on Windows 24.16 or later).

```sh
git clone https://github.com/AffluentMods/nightport.git
cd nightport
npm ci
NIGHTPORT_EDITION=public npm run start      # run it
```

On Windows PowerShell, set the edition first: `$env:NIGHTPORT_EDITION = "public"`, then `npm run start`.

```sh
NIGHTPORT_EDITION=public npx electron-forge package   # a packaged build
npx vitest run                                        # unit tests
npx playwright test                                   # end-to-end tests, after packaging
```

On Linux the end-to-end tests that save a key are skipped: the test tool starts the app without a keyring,
and Nightport keeps no key without one.

## Privacy

Nightport has no servers that see your chats. Messages go straight from your computer to the provider
you chose for that chat. Apart from checking for app updates, Nightport contacts only what you add or
ask for: your providers, your tool servers, the public list of tool servers when you search it, and the
servers of Ollama and GitHub when you let it set up the free AI. The optional account isn't open yet. It
is only for the relay: once you sign in and turn that on, your phone and PC can talk through it,
end-to-end encrypted, so it can't read them. No telemetry, no analytics.

## Security

See [SECURITY.md](SECURITY.md) for how Nightport handles keys, files and your phone, and how to
report a problem privately.

## Support Nightport

Nightport is free and open source. If it's useful to you, you can
[sponsor it on GitHub](https://github.com/sponsors/AffluentMods).

## License

GPL-3.0. See [LICENSE](LICENSE). What others made is in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

© 2026 Affluent Labs LLC. All rights reserved.
