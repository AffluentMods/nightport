// The questions and answers on /faq, also searched by the docs search (/search).
import { PRO_PRICE } from './site.js';

/** @type {{ id: string, title: string, items: { q: string, a: string }[] }[]} */
export const FAQ_GROUPS = [
	{
		id: 'basics',
		title: 'The basics',
		items: [
			{
				q: 'What is Nightport?',
				a: 'A desktop app for Windows and Linux that puts the AI models you use in one place: chats on each of them, huddles where several talk a question through, and your notes, skills and tools. It is free and open source under the GPL-3.0.'
			},
			{
				q: 'Do I need an account?',
				a: 'No. Everything on your computer works without one. The account is only for Pro, which adds the relay to reach your computer from your phone away from home. Neither is open yet.'
			},
			{
				q: 'Which models can I use?',
				a: 'Claude Code, Codex and Antigravity, if you have them installed and signed in, so the plans you already pay for work as they are. Anthropic, OpenAI, Google Gemini, OpenRouter or any OpenAI-compatible service on your own API keys. And Ollama on your own computer.'
			},
			{
				q: 'Does Nightport cost anything to run?',
				a: 'Nightport itself is free. Your models cost what their providers charge you: your own API usage, or the plans you already have. Ollama on your own computer is free.'
			}
		]
	},
	{
		id: 'privacy',
		title: 'Keys and privacy',
		items: [
			{
				q: 'Where are my API keys kept?',
				a: "On your computer. Each key is encrypted before it is saved in Nightport's data folder, and what unlocks it is protected by your operating system: by your Windows account, or by the keyring on Linux. A key is never shown again, never logged, never synced, and only ever sent to the address it was entered for."
			},
			{
				q: 'Do my chats go through your servers?',
				a: 'No. Messages go straight from your computer to the provider behind that chat. With Pro, the relay carries what passes between your phone and your computer, end-to-end encrypted, so it can\'t read it.'
			},
			{
				q: 'Does Nightport collect analytics?',
				a: 'No. There are no analytics, telemetry or crash reports in the app or on this website. Checking for updates downloads public files from this site and sends nothing about you.'
			},
			{
				q: 'Can a model read or change my files?',
				a: 'A chat on a model profile (an API key or Ollama) can only read a project folder after you turn on project access for that chat, and then only list, read and search inside that folder, with files that usually hold secrets kept out. The built-in Ollama choice can look up your notes, past chats and a project\'s docs, and can\'t change files. Claude Code, Codex and Antigravity can change files and run commands, and new chats start on Auto, where they go ahead without asking and aren\'t held to the project folder. Ask first sets tighter limits.'
			},
			{
				q: 'What does Ask first do?',
				a: 'It depends on the program. Claude Code asks you on a card before it changes a file or runs a command that could change something, unless you allowed it. Antigravity runs commands without asking, and asks only before it changes a file outside the folder that holds your project. Codex can\'t ask: it runs commands, and can write only in the folder that holds your project and in temporary folders. All three can save files in the chat\'s own folder and, for a chat in a sidebar folder, in that folder\'s shared folder. Tool servers you add and your browser have cards of their own.'
			}
		]
	},
	{
		id: 'phone',
		title: 'Your phone',
		items: [
			{
				q: 'Is there a phone app?',
				a: 'Free Android and iOS apps are coming soon. They chat on your own keys by themselves, and pair with your computer to follow and drive its chats.'
			},
			{
				q: 'Do I need Pro to use my phone with my computer?',
				a: 'Not at home. Desktop link pairs a phone with your computer by QR code and works on your home network or your own Tailscale, free. Pro adds the relay, for when your phone is somewhere else.'
			},
			{
				q: 'Can the relay read my chats?',
				a: 'No. Your phone and your computer encrypt everything between them with keys only they hold. The relay passes it along and only counts the bytes.'
			}
		]
	},
	{
		id: 'pro',
		title: 'Pro and billing',
		items: [
			{
				q: 'What does Pro cost?',
				a: `${PRO_PRICE}, once. It isn't a subscription: you pay one time and keep Pro. The store or checkout shows the exact price in your currency before you buy. It isn't on sale yet.`
			},
			{
				q: 'What does Pro unlock?',
				a: 'The relay, so your phone reaches your computer away from home, and your phone being woken when a chat on your computer needs you. Nothing that runs on your computer is locked.'
			},
			{
				q: 'Does Pro cover WeldBox too?',
				a: 'Yes. One purchase unlocks Pro in Nightport and in WeldBox, on every device you sign in on with the same account.'
			},
			{
				q: 'Is there anything to cancel?',
				a: "No. Pro is paid once and never renews, so nothing is charged again. On a new phone or computer, sign in with the same account, or use Restore purchases in the phone app.",
			},
			{
				q: 'Can I get a refund?',
				a: "Nothing is refunded automatically. Google Play and the App Store refund under their own policies. For a desktop purchase, write to us and we look at each request."
			},
			{
				q: 'What happens if your server is down?',
				a: 'Everything on your computer keeps working, and so does the phone on your home network. Only the relay waits for the server, and Pro stays as it was last confirmed.'
			}
		]
	}
];
