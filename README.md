<p align="center">
  <img src="assets/logo.png" alt="Nightport" width="96" height="96">
</p>

<h1 align="center">Nightport</h1>

<p align="center">
  <strong>Every model you use, in one desktop app, on the plans and keys you already have.</strong><br>
  Chat with Claude, GPT, Gemini and local models side by side, then put them in a room and let them argue it out.
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: GPL-3.0" src="https://img.shields.io/badge/license-GPL--3.0-blue"></a>
  <img alt="Windows, Linux" src="https://img.shields.io/badge/platform-Windows%20%7C%20Linux-informational">
  <img alt="Electron and TypeScript" src="https://img.shields.io/badge/built%20with-Electron%20%2B%20TypeScript-2f3241">
</p>

<p align="center">
  <img src="docs/screenshots/chat.png" alt="A Nightport chat with a code answer" width="900">
</p>

## Why Nightport

Most AI apps lock you into one provider, one account and one opinion. Nightport is a home for all
of them. It uses Claude Code, OpenAI's Codex CLI and Google's Antigravity CLI if you have them
installed and signed in, so the plans you already pay for work here as they are. Or bring your own
API keys, give each model setup a name and a color, and switch any chat to a different model
whenever you like. When a question matters, don't settle for one answer: start a
**huddle** and let the models check each other's work until they agree.

It runs on your machine, talks only to the providers you pick, and has no analytics or tracking. You
don't need an account. One will be needed only for the relay (not open yet), which lets your phone reach
your PC away from home. It will be free.

## Features

### Huddles: a second (and third) opinion, built in

Right-click a chat and start a huddle. That chat takes part with everything it already knows, and
fresh chats on the other models join it. Nightport passes every answer around, round after round,
until they all agree or the rounds are over (30 minutes or 8 rounds, with more if you want it). You can write into
the room while it runs, pause it, stop one member, or carry on later with the same members. A huddle
ends when you say so, with a summary of what was decided.

<p align="center">
  <img src="docs/screenshots/huddle.png" alt="A huddle where three models agree on a plan" width="900">
</p>

### One chat leads each project

The sidebar has one row for each project. Press it and you are in the chat that leads it; the arrow
shows the rest. With each message you send, the lead hears in a few lines what the project's other chats
finished, and it can ask them for more. When a chat waits for you, its project's row says so.

### Set up for the kind of work it is

Nightport sees whether a project is an app, a site, a server, a game, VR, AI or data work, and suggests
chats with the right jobs and what they need to know. You read every change before it is made, and a
setup can be taken back. **Project checks** run the project's own type check, lint, tests and build, and
name what failed by file and line. For Unreal, Unity and Godot, the game's own engine compiles, validates
and tests it.

### Teams: several chats build one project

Put a team on a project, a game for example. One chat leads: it splits the work, hands each part to a
chat that is free, and checks what comes back. The others build in the same folder, and two tasks that
name the same files never go out at once. Its chats are Claude Code, Codex or Antigravity ones, since
they have to change files.

### Model profiles and crews

A **connection** is a provider and its key. A **profile** is a connection plus a model, with its
own name, shape and color, so five Gemini keys can be five profiles you tell apart at a glance.
Group profiles into **crews** you can call into a huddle with one click.

<p align="center">
  <img src="docs/screenshots/profiles.png" alt="Model profiles in Settings" width="900">
</p>

### Everything else

- **Any provider.** Claude Code, Codex and Antigravity with your own sign-in; Anthropic, OpenAI,
  Google Gemini, OpenRouter or any OpenAI-compatible server on your own keys; and Ollama running
  on your own machine.
- **Your own sign-ins stay yours.** Nightport doesn't ship Claude Code, Codex or Antigravity and
  never sees your password or sign-in tokens. It runs the copies you installed, and their sign-in is
  their own.
- **Claude Code, Codex and Antigravity chats build.** They edit files and run commands as they do in
  your terminal. New chats start in Auto, which goes ahead without asking for most steps; Ask first
  sets tighter limits, different for each of the three, and Full auto looser ones. Rules say which files
  Claude and Antigravity may not open. [SECURITY.md](SECURITY.md) has the details.
- **See and steer the work.** Chats have tabs, and two can share the window. Read what a chat changed line
  by line, comment on the lines, commit it, open a pull request on GitHub or put it back. A chat can work
  in its own copy of a Git project. There is a terminal under every chat, which only you can type in.
- **Project access for API chats, only when you say so.** Turn it on for a chat on an API key or Ollama
  and it can list, read and search one project folder, read only. Private keys and files such as `.env`
  stay blocked, and what it reads goes only to that chat's provider.
- **Chats that work together.** A chat can ask another one something or hand it a task, and the answer
  comes back to the chat that asked. Switch a chat to another AI halfway and it carries on.
- **The Brain.** Your projects, chats and notes drawn as one map. The notes are plain Markdown files in a
  folder you own, and your models can search them.
- **Keys that stay put.** API keys are encrypted with your operating system's secure storage
  (DPAPI on Windows, the macOS Keychain, libsecret on Linux). They never reach the app's window,
  its logs or its database, and only ever go to the provider you entered them for.
- **Built for real work.** Markdown and code with syntax highlighting, files and images in chats,
  search across every conversation, 35 skills to start with, tool servers (MCP), a browser extension,
  schedules and reminders, and a queue for messages you send while a model is still answering.
- **Your phone, too** *(coming soon)*. A free companion app for Android and iOS that pairs with
  the desktop over your own network, encrypted with a certificate pinned when you scan its QR code.

## Download

Installers for Windows and Linux are at
[nightport.affluentlabs.dev](https://nightport.affluentlabs.dev). macOS isn't out yet. You can also build
Nightport from source.

## Build from source

You need Node.js 24 or later.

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

Nightport has no servers that see your chats. Messages go straight from your computer to the
provider you chose for that chat. Apart from checking for app updates, Nightport contacts only
what you add or ask for: your providers, your tool servers, and the public list of tool servers when you
search it. The optional account isn't open yet. It is only for the relay: once you sign in and turn that
on, your phone and PC can talk through it, end-to-end encrypted, so it can't read them. No telemetry, no
analytics.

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
