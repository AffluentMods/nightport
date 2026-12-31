import { GUIDE, guideHref } from '$lib/guide.js';
import { SITE_URL } from '$lib/site.js';

// /llms.txt: a plain-text summary for AI assistants (a proposed convention; nothing depends on it).
export const prerender = true;

export function GET() {
	const body = `# Nightport

> Nightport is a free, open-source (GPL-3.0) desktop app for Windows, macOS and Linux, made by Affluent Labs LLC, that puts the AI models you use in one place. It uses Claude Code, Codex and Antigravity if they are installed and signed in, API keys for Anthropic, OpenAI, Google Gemini, OpenRouter or any OpenAI-compatible service, and Ollama on your own computer. Keys are saved encrypted with the operating system's own protection, chats go straight from the computer to the provider, and there are no analytics, telemetry or crash reports. No account is needed. There is no paid plan. Check the download page for currently available platforms.

## Set up with an AI
- [Guided setup and handoff](${SITE_URL}/start)
- [Compare workflows](${SITE_URL}/compare)
- [All desktop help](${SITE_URL}/llms-full.txt)

Read the relevant plain text section below. For first use start with start.txt and /docs. Ask which computer, AI and tools the person already uses. Keep credentials out of chat. After verifying one AI with Check all or testing a model connection and creating a profile, prepare a short handoff for Ask Nightport (Ctrl+J). See anywhere.txt for its capabilities.

## Product
- [Features](${SITE_URL}/features): models and sign-ins, profiles and crews, huddles where several models talk a question through, Needs you, Ask Nightport, reminders, notes and memory in plain Markdown, the Brain, skills and tool servers (MCP), Android on Google Play and upcoming iOS support, the browser extension
- [Pricing](${SITE_URL}/pricing): everything is free; you pay your AI providers directly
- [Download](${SITE_URL}/download): Windows installer, Linux AppImage and .deb, with SHA-256 checksums
- [Changelog](${SITE_URL}/changelog)
- [Your first ten minutes](${SITE_URL}/docs): install, connect an AI, a first chat, checking changes, a huddle
${GUIDE.map((g) => `- [${g.title}](${SITE_URL}/knowledge/${g.id}.txt) ([web](${SITE_URL}${guideHref(g.id)})): ${g.topics.map((t) => t.title).join('; ')}`).join('\n')}

## Help
- [Questions and answers](${SITE_URL}/faq)
- [Support](${SITE_URL}/support): contact, where the logs are, what Nightport runs on
- [Your account](${SITE_URL}/account): signing in with Google or Apple from the desktop app (sign-in is not open yet), signing out
- [Delete your account](${SITE_URL}/delete-account)

## Trust
- [Privacy and security in the app](${SITE_URL}/docs/security): keys, what goes to providers, what a chat can read and change, Desktop link, the account and relay, updates
- [Privacy](${SITE_URL}/privacy): this website, the sign-in page, what the account server keeps, the relay
- [Outside services](${SITE_URL}/subprocessors): Cloudflare, OVH, Firebase Authentication, Firebase Cloud Messaging, Google Play, the App Store
- [Report a security problem](${SITE_URL}/security-disclosure)
- [Terms](${SITE_URL}/terms)
`;
	return new Response(body, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
