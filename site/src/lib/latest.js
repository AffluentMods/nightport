// The newest version in the app's release notes (release/notes.json), bundled at build time so
// every page, prerendered or not, shows the same number without reading a file at run time.
// A new release updates the badge and the hero's note with the next site build.
import notes from '../../../release/notes.json';

/** @type {{ version: string, date: string, items: string[] }[]} */
const list = Array.isArray(notes) ? notes : [];

/** The newest released version, as "1.2.61". */
export const LATEST_VERSION = list[0]?.version ?? '';

/**
 * One short line on what the newest version brought, for the hero's note. Written by hand per
 * version, because a release note's first line is too long for it. A version with no line here
 * shows "See what's new".
 * @type {Record<string, string>}
 */
export const HEADLINES = {
	'2.0.1': 'Clear steps when an AI is not installed yet, and pictures without a key',
	'2.0.0': 'Say what you want done on Home, and undo what an AI changed',
	'1.8.1': 'Start without Git, and see every command before you allow it',
	'1.8.0': 'Search your Brain, start a chat and follow your team',
	'1.7.5': 'Easier approvals, 100 sound effects and a clearer split view',
	'1.7.3': 'Edit chats together, pin tabs and see your team at work',
	'1.6.0': 'Development guides, Roblox checks and offline dictation',
	'1.5.0': 'One row per project, chat tabs, and a setup for any kind of work',
	'1.4.0': 'A new design on every page, and a terminal under every chat',
	'1.2.99': 'Help for everything, a short tour, and pull requests',
	'1.2.98': 'Updates go in when you quit, or with one click',
	'1.2.97': 'Ctrl+F finds every match in a chat, however old',
	'1.2.96': 'Quick Ask answers the question you just asked',
	'1.2.95': 'Typing stays quick with many chats at work',
	'1.2.94': 'Teams: one chat leads and the others build',
	'1.2.93': 'A new look for the Brain, and chats that answer each other',
	'1.2.92': 'Every file and folder link opens',
	'1.2.91': 'On Auto, a tool server asks once per chat',
	'1.2.90': 'Typing stays quick, and huddles end when you say so',
	'1.2.89': 'Chats work together better, and a new browser extension',
	'1.2.88': 'Switch a chat to another AI, and Opus 5.6 by default',
	'1.2.87': 'A big round of fixes, and nothing you type gets lost',
	'1.2.86': 'Renaming a chat no longer freezes the app',
	'1.2.85': 'The mic checks its setup before you talk',
	'1.2.84': 'Pick the model for every chat in a huddle',
	'1.2.83': 'File links open from anywhere on your PC',
	'1.2.82': 'Opus 5.6 and Sonnet 5.6 in the model menu',
	'1.2.81': 'Home lab tools with their own certificate connect',
	'1.2.80': 'Chats open at the very bottom',
	'1.2.79': 'Tool sign-ins stay up through long jobs',
	'1.2.78': 'Edit a queued message in peace, or send it to another chat',
	'1.2.77': 'Working folders turn blue and stay in place',
	'1.2.76': 'Faster with long chats, and a tidier app',
	'1.2.75': 'Browser chats can tick checkboxes',
	'1.2.74': 'Reply to an answer, and clearer errors',
	'1.2.73': 'Browser setup in three steps, and Pro is US$20 once',
	'1.2.72': 'Faster everywhere, and a Brain your work fills in',
	'1.2.71': 'A live view of each project, and a calmer sidebar',
	'1.2.70': 'Get started in two minutes, or let your AI set it up',
	'1.2.69': 'Get started in two minutes, or let your AI set it up',
	'1.2.68': 'Handoff cards and 3D models in Assets',
	'1.2.67': 'Click a folder to open its project',
	'1.2.66': 'The message box grows as you type again',
	'1.2.65': 'Watch the Brain light up as your models work',
	'1.2.64': 'Works with the Codex app from the Microsoft Store',
	'1.2.63': 'Long chats stay quick, and the Brain opens faster',
	'1.2.62': "Huddles show who's typing, and a clearer Brain",
	'1.2.61': 'Updates itself, and a new window design',
	'1.2.60': 'Several Codex accounts, a project mode and dark themes'
};

export const LATEST_HEADLINE = HEADLINES[LATEST_VERSION] ?? "See what's new";

/** The newest release's date, as written in the notes (YYYY-MM-DD). */
export const LATEST_DATE = list[0]?.date ?? '';

/**
 * What kind of change a release-note line is, for the changelog's small tags. The notes are plain
 * sentences with no tag of their own, so this reads the wording: a line about something that no
 * longer goes wrong or works again is a fix, one that introduces something is new, and the rest
 * improve what was there.
 * @param {string} line
 * @returns {'New' | 'Improved' | 'Fixed'}
 */
export function kindOf(line) {
	if (/\b(no longer|(\w+s|work) again|fix(ed|es)?|instead of (asking|failing|crashing))\b/i.test(line)) return 'Fixed';
	if (/\b(new|now)\b|\bis in every build\b/i.test(line)) return 'New';
	return 'Improved';
}
