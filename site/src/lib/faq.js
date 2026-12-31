// The questions and answers on /faq, also searched by the docs search (/search).

/** @type {{ id: string, title: string, items: { q: string, a: string }[] }[]} */
export const FAQ_GROUPS = [
	{
		id: 'basics',
		title: 'The basics',
		items: [
			{
				q: 'What is Nightport?',
				a: 'A desktop app for Windows, macOS and Linux that puts the AI models you use in one place: chats on each of them, huddles where several talk a question through, and your notes, skills and tools. It is free and open source under the GPL-3.0.'
			},
			{
				q: 'Do I need an account?',
				a: 'No. Everything on your computer works without one. The account is only for the relay, to reach your computer from your phone away from home. Neither is open yet.'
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
				a: 'No. Messages go straight from your computer to the provider behind that chat. The relay, once it opens, carries what passes between your phone and your computer, end-to-end encrypted, so it can\'t read it.'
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
				a: 'Get the free Android app on Google Play. Chat with your own keys or pair with your computer to follow and manage its chats. iOS is coming soon.'
			},
			{
				q: 'Can my phone reach my computer away from home?',
				a: 'On your home network or your own Tailscale, yes: Desktop link pairs them by QR code. Our own relay, for when your phone is somewhere else, is not open yet. It will be free, and needs a free account so it knows which computer is yours.'
			},
			{
				q: 'Can the relay read my chats?',
				a: 'No. Your phone and your computer encrypt everything between them with keys only they hold. The relay passes it along and only counts the bytes.'
			}
		]
	},
	{
		id: 'cost',
		title: 'What it costs',
		items: [
			{
				q: 'What does Nightport cost?',
				a: 'Nothing. The whole app is free and open source: there is no paid plan, no trial and no limit that a payment lifts. You pay your AI providers as you do now.'
			},
			{
				q: 'Will the relay cost anything?',
				a: 'No. When it opens it is free too. It has a fair limit on how much data one account can carry, so it stays usable for everyone.'
			},
			{
				q: 'What happens if your server is down?',
				a: 'Everything on your computer keeps working, and so does the phone on your home network. Only the relay waits for the server.'
			}
		]
	}
];
