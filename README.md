<p align="center">
  <img src="assets/logo.png" alt="Nightport" width="96" height="96">
</p>

<h1 align="center">Nightport</h1>

<p align="center">
  <strong>Every model you use, in one desktop app, on your own keys.</strong><br>
  Chat with Claude, GPT, Gemini and local models side by side, then put them in a room and let them argue it out.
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
of them. Bring your own API keys, give each model setup a name and a color, and switch any chat to
a different model whenever you like. When a question matters, don't settle for one answer: start a
**huddle** and let the models check each other's work until they agree.

It runs on your machine, talks only to the providers you pick, and has no accounts, analytics or
tracking.

## Features

### Huddles: a second (and third) opinion, built in

Right-click a chat and start a huddle. That chat takes part with everything it already knows, and
fresh chats on the other models join it. Nightport passes every answer around, round after round,
until they all agree or the time is up (30 minutes, with more if you want it). You can write into
the room while it runs, pause it, stop one member, or carry on later with the same members.

<p align="center">
  <img src="docs/screenshots/huddle.png" alt="A huddle where three models agree on a plan" width="900">
</p>

### Model profiles and crews

A **connection** is a provider and its key. A **profile** is a connection plus a model, with its
own name, shape and color, so five Gemini keys can be five profiles you tell apart at a glance.
Group profiles into **crews** you can call into a huddle with one click.

<p align="center">
  <img src="docs/screenshots/profiles.png" alt="Model profiles in Settings" width="900">
</p>

### Everything else

- **Any provider.** Anthropic, OpenAI, Google Gemini, OpenRouter or any OpenAI-compatible server,
  and Ollama running on your own machine.
- **Project access, only when you say so.** Turn it on for a chat and it can list, read and search
  one project folder, read only. Secret files such as `.env` stay blocked, and what it reads goes
  only to that chat's provider.
- **Keys that stay put.** API keys are encrypted with your operating system's secure storage
  (DPAPI on Windows, the macOS Keychain, libsecret on Linux). They never reach the app's window,
  its logs or its database, and only ever go to the provider you entered them for.
- **Built for real work.** Markdown and code with syntax highlighting, files and images in chats,
  search across every conversation, notes, skills, and a queue for messages you send while a model
  is still answering.
- **Your phone, too** *(coming soon)*. A free companion app for Android and iOS that pairs with
  the desktop over your own network, encrypted with a certificate pinned when you scan its QR code.

## Download

Installers for Windows, macOS and Linux are coming soon at
[nightport.affluentlabs.dev](https://nightport.affluentlabs.dev). Until then, build it from source.

## Build from source

You need Node.js 22 or later.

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

## Privacy

Nightport has no servers that see your chats. Messages go straight from your computer to the
provider you chose for that chat. Apart from checking for app updates, it contacts nothing else:
no accounts, no telemetry, no analytics.

## Security

See [SECURITY.md](SECURITY.md) for how Nightport handles keys, files and your phone, and how to
report a problem privately.

## Support Nightport

Nightport is free and open source. If it's useful to you, you can
[sponsor it on GitHub](https://github.com/sponsors/AffluentMods).

## License

GPL-3.0. See [LICENSE](LICENSE).

© 2026 Affluent Labs LLC. All rights reserved.
