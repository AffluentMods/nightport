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
					{ id: 'connection', label: 'Connect one AI', words: 'claude chatgpt codex gemini ollama api key sign in' },
					{ id: 'chat', label: 'Give it a job', words: 'first chat project folder auto ask first' },
					{ id: 'changes', label: 'Check what it did', words: 'files diff commit discard git' },
					{ id: 'huddles', label: 'Have two AIs agree', words: 'huddle rounds several models' },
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
					{ id: 'dictation', label: 'Dictation', words: 'microphone voice speech recording offline whisper' },
					{ id: 'errors', label: 'Errors you see' },
					{ id: 'project-access', label: 'Project access', words: 'files env secrets change auto ask first' },
					{ id: 'huddles', label: 'Huddles' },
					{ id: 'desktop-link', label: 'Desktop link', words: 'phone certificate pinned' },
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
