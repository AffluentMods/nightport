// Every outside service Nightport's own servers and this site rely on, for /subprocessors and
// /privacy. Only what is in use: Cloudflare (wrangler.jsonc, and the tunnel in front of the
// server), OVH (the server), Firebase Authentication (src/lib/signin.js, the phone apps), Firebase
// Cloud Messaging (the backend's /v1/push/wake), Google Play and
// the App Store (the phone apps). Add a service here before it is used.

/**
 * @typedef {{ id: string, company: string, name: string, does: string, sees: string, terms: 'ours' | 'theirs' }} Service
 * `ours`: it works for us under its terms of service and processes data to provide that service.
 * `theirs`: you deal with that company yourself when you choose to, under its own privacy policy.
 */

/** @type {Service[]} */
export const SERVICES = [
	{
		id: 'cloudflare',
		company: 'Cloudflare, Inc.',
		name: 'Cloudflare Workers, R2 and Tunnel',
		does: 'Hosts this website and the downloads, and sits in front of our server, so every request to the site or the relay passes through it.',
		sees: 'Your IP address and request details, as any web host does. What goes through the relay is end-to-end encrypted, so it can\'t read that.',
		terms: 'ours'
	},
	{
		id: 'cloudflare-email',
		company: 'Cloudflare, Inc.',
		name: 'Cloudflare Email Routing',
		does: 'Carries mail to our contact address, and the AI answers you report in the phone app, to our mailbox at Google.',
		sees: 'What is in the mail or the report. A report says nothing about who sent it.',
		terms: 'ours'
	},
	{
		id: 'ovh',
		company: 'OVH',
		name: 'Server hosting',
		does: 'Runs our server: the account service and the relay.',
		sees: 'What the server keeps (see the privacy page), and the relay\'s encrypted traffic, which it can\'t read.',
		terms: 'ours'
	},
	{
		id: 'firebase-auth',
		company: 'Google LLC',
		name: 'Firebase Authentication',
		does: 'Signs you in with Google or Apple, for the Nightport account.',
		sees: 'Your email address, name, the ID of the Google or Apple account you signed in with, and when you signed in.',
		terms: 'ours'
	},
	{
		id: 'fcm',
		company: 'Google LLC',
		name: 'Firebase Cloud Messaging',
		does: 'Wakes your phone when a chat on your computer needs you, if you turn it on in the phone app.',
		sees: 'Your phone\'s message token and a message that only says "wake". Never chat content.',
		terms: 'ours'
	},
	{
		id: 'google-sign-in',
		company: 'Google LLC',
		name: 'Sign in with Google',
		does: 'If you choose it, proves who you are to Firebase Authentication.',
		sees: 'That you signed in to Nightport.',
		terms: 'theirs'
	},
	{
		id: 'apple-sign-in',
		company: 'Apple Inc.',
		name: 'Sign in with Apple',
		does: 'If you choose it, proves who you are to Firebase Authentication.',
		sees: 'That you signed in to Nightport.',
		terms: 'theirs'
	},
	{
		id: 'google-play',
		company: 'Google LLC',
		name: 'Google Play',
		does: 'Hands out the Android app and its updates.',
		sees: 'That you installed Nightport, under your Google account.',
		terms: 'theirs'
	},
	{
		id: 'app-store',
		company: 'Apple Inc.',
		name: 'App Store',
		does: 'Hands out the iPhone and iPad app and its updates.',
		sees: 'That you installed Nightport, under your Apple ID.',
		terms: 'theirs'
	}
];
