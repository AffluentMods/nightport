// The docs' sections, for the sidebar, each page's "On this page" list and the search (/search).
// Each part names a heading id on its page; the words are what the search matches besides the label.

/** @type {{ title: string, pages: { href: string, label: string, parts: { id: string, label: string, words?: string }[] }[] }[]} */
export const DOCS = [
	{
		title: 'Start',
		pages: [
			{
				href: '/docs',
				label: 'Getting started',
				parts: [
					{ id: 'install', label: 'Install', words: 'download installer windows macos linux setup' },
					{ id: 'connection', label: 'Add a connection', words: 'api key provider anthropic openai gemini openrouter ollama' },
					{ id: 'profile', label: 'Make a profile', words: 'model name color icon' },
					{ id: 'chat', label: 'Start a chat', words: 'message composer' },
					{ id: 'project-access', label: 'Turn on project access', words: 'files folder read only change auto ask first' },
					{ id: 'huddles', label: 'Huddles and crews', words: 'rounds agree crew several models' },
					{ id: 'teams', label: 'Teams', words: 'lead builders tasks work list game together' },
					{ id: 'desktop-link', label: 'Pair a phone', words: 'qr code tailscale phone desktop link' }
				]
			}
		]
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
