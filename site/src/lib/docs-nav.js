// The docs' sections, for the sidebar, each page's "On this page" list and the search (/search).
// Each part names a heading id on its page; the words are what the search matches besides the label.

import { GUIDE, guideHref } from './guide.js';

/** @type {{ title: string, pages: { href: string, label: string, parts: { id: string, label: string, words?: string }[] }[] }[]} */
export const DOCS = [
	{
		title: 'Start',
		pages: [
			{
				href: '/docs',
				label: 'Your first ten minutes',
				parts: [
					{ id: 'install', label: 'Install it', words: 'download installer windows macos linux setup getting started tutorial' },
					{ id: 'connection', label: 'Connect one AI', words: 'claude chatgpt codex gemini ollama free private ai local model api key sign in' },
					{ id: 'chat', label: 'Give it a job', words: 'first chat project folder auto asks first permission' },
					{ id: 'changes', label: 'Check what it did', words: 'files diff keep undo commit discard git' },
					{ id: 'huddles', label: 'Have two AIs agree', words: 'huddle talk it over team up rounds several models' },
					{ id: 'help', label: 'Find out anything else', words: 'help guide ask nightport' },
					{ id: 'more', label: 'The whole guide' }
				]
			}
		]
	},
	{
		title: 'Guide',
		pages: GUIDE.map((g) => ({
			href: guideHref(g.id),
			label: g.title,
			parts: g.topics.map((t) => ({
				id: t.id,
				label: t.title,
				words: [t.words, t.what, ...t.steps, ...(t.notes ?? [])].join(' ').replace(/\*\*|`/g, '')
			}))
		}))
	},
	{
		title: 'Trust',
		pages: [
			{
				href: '/docs/security',
				label: 'Privacy and security',
				parts: [
					{ id: 'keys', label: 'Your API keys', words: 'keychain keyring encrypted storage' },
					{ id: 'providers', label: 'What goes to a provider', words: 'privacy data sent about me rules files dictation' },
					{ id: 'free-ai', label: 'The free AI on your computer', words: 'ollama local model private offline download checksum' },
					{ id: 'dictation', label: 'Dictation', words: 'microphone voice speech recording offline whisper' },
					{ id: 'errors', label: 'Errors you see' },
					{ id: 'may-do', label: 'What an AI may do by itself', words: 'permission asks first stays in the folder looks only works without asking auto full auto sandbox delete env secrets' },
					{ id: 'project-access', label: 'A chat on a key or on the free AI', words: 'project access files env secrets read' },
					{ id: 'undo', label: 'Copies for undo', words: 'undo restore checkpoint rewind 30 days encrypted' },
					{ id: 'backup', label: 'A backup', words: 'backup restore new computer export' },
					{ id: 'preview', label: 'The page beside a chat', words: 'preview run app' },
					{ id: 'huddles', label: 'Several AIs together', words: 'huddle talk it over team lead' },
					{ id: 'desktop-link', label: 'Your phone', words: 'desktop link phone certificate pinned qr code pairing' },
					{ id: 'account', label: 'The account and the relay', words: 'pro relay end-to-end encrypted' },
					{ id: 'updates', label: 'Updates', words: 'signed update' },
					{ id: 'problems', label: 'Found a problem?', words: 'report vulnerability' }
				]
			}
		]
	},
	{
		title: 'Help',
		pages: [
			{ href: '/faq', label: 'Questions and answers', parts: [] },
			{ href: '/support', label: 'Support', parts: [] },
			{ href: '/security-disclosure', label: 'Report a security problem', parts: [] }
		]
	}
];
