// The questions and answers on /faq, also searched by the docs search (/search).
import { HAD_IT_BEFORE, NEW_CHATS, ONLY_CLAUDE_ASKS } from './newChats.js';

/** @type {{ id: string, title: string, items: { q: string, a: string }[] }[]} */
export const FAQ_GROUPS = [
	{
		id: 'basics',
		title: 'The basics',
		items: [
			{
				q: 'What is Nightport?',
				a: 'A desktop app for Windows, macOS and Linux that puts the AIs you use in one place. You ask for something, see what it changed, and keep it or take it back. Several AIs can work together, and your notes, skills and tools are there in every chat. It is free and open source under the GPL-3.0.'
			},
			{
				q: 'Do I need an account?',
				a: 'No. Everything on your computer works without one. The account is only for the relay, to reach your computer from your phone away from home. Neither is open yet.'
			},
			{
				q: 'Which AIs can I use?',
				a: 'Claude, ChatGPT and Gemini on your own account, through their makers\' programs (Claude Code, Codex and Antigravity). Anthropic, OpenAI, Google Gemini, OpenRouter or any OpenAI-compatible service on your own API keys. And a free AI on your own computer, which Nightport sets up for you.'
			},
			{
				q: 'Does Nightport cost anything to run?',
				a: 'Nightport itself is free. Your AIs cost what their makers charge you: the plan you already have, or what you use on a key. The free AI on your own computer costs nothing.'
			},
			{
				q: 'Can I use it without an account or a key at all?',
				a: 'Yes. In Settings, Your AIs, press Set up beside An AI on this computer. The small one is a download of about 6 GB and needs 8 GB of memory. It works without internet and is good for questions and writing. It can read a project when you allow it, but it never changes a file.'
			}
		]
	},
	{
		id: 'privacy',
		title: 'Keys and privacy',
		items: [
			{
				q: 'Where are my API keys kept?',
				a: "On your computer. Each key is encrypted before it is saved in Nightport's data folder, and what unlocks it is protected by your operating system: by your Windows account, the Keychain on a Mac, or the keyring on Linux. A key is never shown again, never logged, never synced, and only ever sent to the address it was entered for."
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
				a: 'The free AI and a chat on a key never change a file. They can read a project only after you allow it for that chat, with files that usually hold secrets kept out. Claude, ChatGPT and Gemini can change files and run commands. ' +
					`${NEW_CHATS} ${ONLY_CLAUDE_ASKS} ${HAD_IT_BEFORE}`
			},
			{
				q: 'What may each AI do by itself?',
				a: 'You see it under the message box of each chat, and can change it there. Claude has Asks first (it shows each change and command on a card and waits for your yes), Asks when it matters (it changes files by itself and asks before commands) and Looks only. ChatGPT has Stays in the folder (it changes files and runs commands without asking, and can write only in the folder your project is in, the chat\'s own folder and temporary folders; on Windows its commands can still delete files outside them) and Looks only. Gemini has one: Works without asking. It asks only before it writes a file outside the folder your project is in.'
			},
			{
				q: 'Can I undo what an AI did?',
				a: 'Its changes to your files, yes. Nightport saves copies before Claude, ChatGPT or Gemini changes them, in any folder, and keeps them 30 days and up to 5 GB unless you change that. Files that hold keys by their name are never copied. What a command changed outside the project\'s folder, or sent or published online, can\'t be taken back.'
			},
			{
				q: 'How do I back up my chats?',
				a: 'In Settings, Storage and backup, press Back up now. You get one file with your chats, notes, settings, colors and shortcuts. Keys, sign-ins, the files and pictures of chats and your projects are never in it. It is not encrypted, so keep it where only you can open it.'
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
				a: 'On your home network or your own Tailscale, yes: you pair them once with a QR code. Our own relay, for when your phone is somewhere else, is not open yet. It will be free, and needs a free account so it knows which computer is yours.'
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
