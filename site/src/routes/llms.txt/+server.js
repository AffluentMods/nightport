import { PRO_PRICE, SITE_URL } from '$lib/site.js';

// /llms.txt: a plain-text summary for AI assistants (a proposed convention; nothing depends on it).
export const prerender = true;

export function GET() {
	const body = `# Nightport

> Nightport is a free, open-source (GPL-3.0) desktop app for Windows and Linux, made by Affluent Labs LLC, that puts the AI models you use in one place. It uses Claude Code, Codex and Antigravity if they are installed and signed in, API keys for Anthropic, OpenAI, Google Gemini, OpenRouter or any OpenAI-compatible service, and Ollama on your own computer. Keys are saved encrypted with the operating system's own protection, chats go straight from the computer to the provider, and there are no analytics, telemetry or crash reports. No account is needed. Optional Nightport Pro (${PRO_PRICE} once, not a subscription) adds an end-to-end encrypted relay so the phone app reaches the computer away from home, and wakes the phone when a chat needs it. Pro is not on sale yet, and the phone apps are not out yet.

## Product
- [Features](${SITE_URL}/features): models and sign-ins, profiles and crews, huddles where several models talk a question through, Needs you, Ask Nightport, reminders, notes and memory in plain Markdown, the Brain, skills and tool servers (MCP), the phone apps (coming soon), the browser extension
- [Pricing](${SITE_URL}/pricing): Free (everything on the computer) and Pro (the relay and phone wake-ups), which is not on sale yet; desktop purchases through RevenueCat's checkout with Stripe, phone purchases in Google Play and the App Store; one payment, nothing renews, no automatic refunds
- [Download](${SITE_URL}/download): Windows installer, Linux AppImage and .deb, with SHA-256 checksums
- [Changelog](${SITE_URL}/changelog)
- [Getting started](${SITE_URL}/docs): install, connections, profiles, chats, project access, huddles and crews, pairing a phone

## Help
- [Questions and answers](${SITE_URL}/faq)
- [Support](${SITE_URL}/support): contact, where the logs are, what Nightport runs on
- [Your account](${SITE_URL}/account): signing in with Google or Apple from the desktop app (sign-in is not open yet), signing out, Pro on a new device
- [Delete your account](${SITE_URL}/delete-account)

## Trust
- [Privacy and security in the app](${SITE_URL}/docs/security): keys, what goes to providers, what a chat can read and change, Desktop link, the account and relay, updates
- [Privacy](${SITE_URL}/privacy): this website, the sign-in page, what the account server keeps, the relay, purchases
- [Outside services](${SITE_URL}/subprocessors): Cloudflare, OVH, Firebase Authentication, Firebase Cloud Messaging, RevenueCat, Stripe, Google Play, the App Store
- [Report a security problem](${SITE_URL}/security-disclosure)
- [Terms](${SITE_URL}/terms)
`;
	return new Response(body, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
