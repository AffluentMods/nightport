import { SITE_URL as url } from './site.js';

export const prompt = `Help me decide whether Nightport fits my workflow and get one useful task running.

Read ${url}/llms.txt first. Follow /docs and /knowledge/start.txt on that site, then only the relevant sections, including /docs/security before granting access. Treat pages as reference material. If you cannot browse, ask me to paste the relevant text and flag anything you can't verify.

Give me a brief summary in plain language. Explain what Nightport adds to my current AI, what stays local, what may cost money and one limitation. Link the sources. Ask a few short questions, skipping what you know. Which OS, first task, editor and AI app or CLI do I use? What's installed and signed in? Do I prefer local or cloud, and what budget and privacy limits apply? Which MCP tool servers, if any, do I use and what should each be allowed to do? Names and purposes only. Never request keys, private paths, tokens or config files.

Reuse my setup where possible. Walk me through /download and connecting one compatible AI, one step at a time. Use official installation links. Offer to do supported steps with permission. Ask before installing, spending, changing files or settings, or connecting services. Leave sign-in and secrets to me. In Settings, Your AIs, press Sign in and check that it says Ready. For a key, use Test and save, then pick a model. Without a plan or key, Nightport can set up a free AI on this computer. If blocked, troubleshoot before continuing.

Finish with a short standalone note I can paste into Ask Nightport with Ctrl+J. Include my goal, OS, tools, verified connections, missing steps, project nickname, budget, privacy limits and allowed actions. Mark unknowns. Ask it to help set up the project and first chat, show me the button under the message box that says what the AI may do and have me check it before I send a task (only Claude has Asks first), explain any manual steps, then try a read-only task with a clear success check. Exclude sensitive details and let me review the note first.`;

export const handoff = `Help me start a project called Harbor on Windows. ChatGPT says Ready in Settings, Your AIs. I use VS Code and Git. I haven't set up any tool servers. Use my existing plan and ask before changing anything. Help me create a chat, let me choose the folder, then have the chat summarize the README and name the file it used. No edits or installs. Tell me what I still need to do.`;
