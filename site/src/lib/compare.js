// What the comparison pages say. The cells come from data/compare-facts.json, a copy of the checked facts: put a
// newer file in its place and the tables, the versions and the dates follow. The sentences below are written by
// hand, and each names the cells it rests on with the verdict they had. tests/unit/site-compare.test.ts fails
// when one of those changes, so a sentence can't outlive its facts.
import { counted } from './counts.js';
import checked from './data/compare-facts.json';
import { LATEST_DATE, LATEST_VERSION } from './latest.js';
import { HAD_IT_BEFORE, NEW_CHATS } from './newChats.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Our newest version and its day, from release/notes.json. @param {string} text */
const released = (text) =>
	text.replace('{version}', LATEST_VERSION).replace('{released}', day(LATEST_DATE)).replace('{released iso}', LATEST_DATE);

/** {guides} and {skills} in an answer are counted in the source when the site is built. */
const facts = checked.map((f) => ({
	...f,
	answer: released(counted(f.answer)),
	page_version: released(f.page_version),
	quote: released(f.quote)
}));

export const FACTS = facts;
export const cell = (/** @type {string} */ id) => facts.find((f) => f.id === id);

export const APPS = [...new Map(facts.map((f) => [f.app, f.app_name]))].map(([id, name]) => ({ id, name }));
export const appName = (/** @type {string} */ id) => APPS.find((a) => a.id === id)?.name ?? id;

/** The rows that every one of these apps has, in their groups. @param {string[]} apps */
export function groupsFor(apps) {
	/** @type {Map<string, { row: string, label: string }[]>} */
	const groups = new Map();
	for (const f of facts) {
		if (f.app !== apps[0] || !apps.every((a) => cell(`${a}.${f.row}`))) continue;
		if (!groups.has(f.group)) groups.set(f.group, []);
		groups.get(f.group)?.push({ row: f.row, label: f.row_label });
	}
	return [...groups].map(([name, rows]) => ({ name, id: `g-${name.toLowerCase().replaceAll(' ', '-')}`, rows }));
}

/** 2026-12-31 as 31 December 2026, or 31 Dec 2026. @param {string} iso */
export function day(iso, short = false) {
	const [y, m, d] = iso.split('-').map(Number);
	return `${d} ${short ? MONTHS[m - 1].slice(0, 3) : MONTHS[m - 1]} ${y}`;
}
/** When these apps were read: one date, or the first and the last. @param {string[]} apps */
export function readOn(apps, short = false) {
	const dates = facts.filter((f) => apps.includes(f.app)).map((f) => f.read_on).sort();
	const [a, b] = [dates[0], dates[dates.length - 1]];
	return a === b ? day(a, short) : `${day(a, short)} to ${day(b, short)}`;
}

/** The app's version in a fact, without our commit number. @param {{ page_version: string }} f */
export function version(f) {
	const v = f.page_version
		.replace(/^page changed [\d-]+; /, '')
		.replace(/^app /, '')
		.replace(/\([0-9a-f]{8}, /, '(')
		.replace(/\d{4}-\d\d-\d\d/g, (d) => day(d, true));
	return /^\d/.test(v) ? `version ${v}` : v;
}
/** The day the page itself last changed, where its maker says so. @param {{ page_version: string }} f */
export function pageDay(f) {
	const d = /^page changed ([\d-]+);/.exec(f.page_version);
	return d ? day(d[1], true) : '';
}
/** Where a source is, in a word that fits a narrow column. @param {string} url */
export function host(url) {
	const h = new URL(url).hostname.replace(/^www\./, '');
	if (h === 'github.com' || h === 'raw.githubusercontent.com') return 'GitHub';
	return h === 'nightport.affluentlabs.dev' ? 'our site' : h;
}

/** @typedef {{ text: string, on: Record<string, string> }} Claim */
/** @param {string} text @param {string} on @returns {Claim} */
const say = (text, on) => ({
	text,
	on: Object.fromEntries(on.split(', ').map((s) => /** @type {[string, string]} */ (s.split('='))))
});

/** An app that changed its name lately: when, where its maker says so, and the day we looked. @type {Record<string, { was: string, since: string, url: string, looked: string }>} */
export const RENAMED = {
	cursor: { was: 'Cursor', since: '2026-11-30', url: 'https://grok.com/news/cursor-is-now-grok-build', looked: '2026-12-31' }
};

/** Where Nightport is weak, on every comparison page. */
export const WEAK = [
	say('ChatGPT never asks before it acts, whatever you choose. Claude asks on a card, and Gemini only before it writes outside its folders.', 'nightport.approve=partly'),
	say(`${NEW_CHATS} ${HAD_IT_BEFORE}`, 'nightport.default=partly'),
	say('Chats on an API key or on the free AI can read a project, but never change it.', 'nightport.apikeys=partly, nightport.local=partly'),
	say('There is no iPhone app. The Android app needs the same network or Tailscale.', 'nightport.phone=partly'),
	say('Undo brings back files from copies kept 30 days. What a command changed outside the project, or sent online, it can’t take back.', 'nightport.undo=yes')
];

/** Who each app is for: a judgement from the cells. @type {Record<string, string>} */
export const PICK = {
	nightport: 'You work on one computer with a Claude, ChatGPT or Google plan, want models to argue a plan out first, and want nothing tracked.',
	t3code: 'You use several computers and a phone, or an agent Nightport does not support.',
	orca: 'You want to hand out work from Slack or Linear, run many kinds of agents, or work over SSH.',
	conductor: 'You are on a Mac and want one chat to run the rest.',
	'claude-desktop': 'You only use Claude and want the least to set up.',
	'chatgpt-codex': 'You only use ChatGPT and want a sandbox without thinking about it.',
	cursor: 'You write much of the code yourself and want help inside the editor.',
	vscode: 'Your team already lives in VS Code, or you want local models that can build.'
};

/** Where each app is ahead of Nightport. @type {Record<string, Claim[]>} */
export const AHEAD = {
	t3code: [
		say('It works with ten kinds of agent, and any from the ACP registry. Nightport builds with three.', 't3code.agents=yes, nightport.agents=partly'),
		say('It has phone apps for iPhone and Android, in both stores. Nightport is on Android only.', 't3code.phone=yes, nightport.phone=partly'),
		say('A chat can run on another computer, over its own relay, your network, Tailscale or SSH. Nightport chats run only where Nightport is.', 't3code.remote=yes, nightport.remote=no'),
		say('An idle chat can move to another computer with its unpushed work. Nightport chats cannot move.', 't3code.handoff=yes, nightport.handoff=no'),
		say('It watches a pull request and wakes the agent when a check fails. In Nightport you tick the failure and send it.', 't3code.ci=yes, nightport.ci=partly'),
		say('It handles pull requests on GitHub, GitLab, Bitbucket and others. Nightport does GitHub only.', 't3code.pr=yes, nightport.pr=partly'),
		say('It has a browser and a file editor in its side panel. Nightport shows only the page you are making. For the web, chats use your own browser, and files open to read.', 't3code.browser=yes, t3code.editor=yes, nightport.browser=partly, nightport.editor=no'),
		say('A webhook can start a task. Nightport starts on a schedule or by hand.', 't3code.schedules=yes, nightport.schedules=partly'),
		say('Its Welcome page installs the agent for you. Nightport sets up its free AI, but Claude Code, Codex and Antigravity you install yourself.', 't3code.setup=yes, nightport.setup=yes'),
		say('You can install it with Homebrew, winget, Scoop, apt, AUR or Nix. Nightport has plain downloads.', 't3code.install=yes, nightport.install=partly')
	],
	orca: [
		say('Any command line agent works, and over 20 have a chat view. Nightport builds with three.', 'orca.agents=yes, nightport.agents=partly'),
		say('Bots take work from Slack, GitHub, Linear, Discord and Telegram. Nightport has none.', 'orca.bots=yes, nightport.bots=no'),
		say('Work can run over SSH, on your own server or on a cloud machine. Nightport chats run only where Nightport is.', 'orca.remote=yes, nightport.remote=no'),
		say('It has iPhone and Android apps, which it still calls a beta, with push messages. Nightport is on Android only, and push away from home is not there yet.', 'orca.phone=yes, orca.notifications=yes, nightport.phone=partly, nightport.notifications=partly'),
		say('It has a browser for each worktree and the editor VS Code uses. Nightport shows only the page you are making, and files open to read.', 'orca.browser=yes, orca.editor=yes, nightport.browser=partly, nightport.editor=no'),
		say('It can switch accounts by itself when one reaches its limit. In Nightport you switch.', 'orca.accounts=yes, nightport.accounts=yes'),
		say('It sends failing checks back to an agent, and works with GitLab and others too. Nightport does GitHub only.', 'orca.ci=yes, orca.pr=yes, nightport.ci=partly, nightport.pr=partly'),
		say('Automations can start when something happens in a connected app. Nightport starts on a schedule or by hand.', 'orca.schedules=yes, nightport.schedules=partly'),
		say('Search reaches past sessions of many agents on connected computers. Nightport searches its own chats.', 'orca.search=yes, nightport.search=yes')
	],
	conductor: [
		say('One free model that needs no plan or key and works in a workspace. Nightport’s free AI reads a project, but never changes it.', 'conductor.noplan=partly, nightport.noplan=partly'),
		say('It opens the pull request, fixes failed checks and merges.', 'conductor.pr=yes, nightport.pr=partly'),
		say('An iPhone app that works with your Mac, and cloud workspaces on a paid plan.', 'conductor.phone=partly, conductor.remote=partly, nightport.phone=partly, nightport.remote=no')
	],
	'claude-desktop': [
		say('It makes the pull request, watches the checks, fixes failures and can merge.', 'claude-desktop.pr=yes, nightport.pr=partly'),
		say('Chats can run in the cloud or over SSH, and the phone app is on both systems.', 'claude-desktop.remote=yes, claude-desktop.phone=yes, nightport.remote=no, nightport.phone=partly'),
		say('A browser pane that Claude can use.', 'claude-desktop.browser=yes, nightport.browser=partly')
	],
	'chatgpt-codex': [
		say('A sandbox that is on by default, with no network. In Nightport only ChatGPT chats have one, and on Windows it doesn’t stop deletes.', 'chatgpt-codex.sandbox=yes, nightport.sandbox=partly'),
		say('Some Codex use on the free ChatGPT plan.', 'chatgpt-codex.noplan=yes, nightport.noplan=partly'),
		say('iPhone and Android control, SSH hosts and the cloud.', 'chatgpt-codex.phone=yes, chatgpt-codex.remote=yes, nightport.phone=partly, nightport.remote=no')
	],
	cursor: [
		say('A sandbox for shell commands. In Nightport only ChatGPT chats have one.', 'cursor.sandbox=yes, nightport.sandbox=partly'),
		say('It takes work from Slack, Teams, GitHub, Linear and Jira.', 'cursor.bots=yes, nightport.bots=no'),
		say('Phone apps on both systems, and agents in its cloud, over SSH or on your own machines.', 'cursor.phone=yes, cursor.remote=yes, nightport.phone=partly, nightport.remote=no')
	],
	vscode: [
		say('Local models can work as agents. In Nightport they only read.', 'vscode.local=yes, vscode.noplan=yes, nightport.local=partly'),
		say('It starts on Manual permissions. In a new Nightport only Claude starts by asking before its own steps.', 'vscode.default=yes, nightport.default=partly'),
		say('Checkpoints restore the files and the chat together. In Nightport, undo brings back the files and the messages stay.', 'vscode.undo=yes, nightport.undo=yes')
	]
};

/** The two apps with a page of their own. */
export const PAGES = {
	t3code: {
		slug: 't3-code',
		home: 'https://t3.codes/',
		description: 'Nightport and T3 Code side by side, each point with its source: agents, phone apps, remote work, approvals, undo, privacy and price.',
		lead: 'T3 Code reaches further: more agents, more computers, an iPhone app. Nightport stays on one computer and has models that discuss a plan, a limit for each project and no tracking.',
		theirs: [
			say('You move between several computers, or want to follow work from an iPhone.', 't3code.remote=yes, t3code.phone=yes, nightport.remote=no'),
			say('You use an agent other than Claude Code, Codex or Antigravity.', 't3code.agents=yes, nightport.agents=partly'),
			say('You want the app to watch a pull request and carry on when a check fails.', 't3code.ci=yes, nightport.ci=partly')
		],
		ours: [
			say('You want several models to discuss a plan in rounds before anyone builds.', 'nightport.discuss=yes, t3code.discuss=partly'),
			say('You want to cap how much of your plan one project may use.', 'nightport.usage=yes, t3code.usage=partly'),
			say('You want an app that sends no usage data at all.', 'nightport.telemetry=yes, t3code.telemetry=no')
		],
		best: [
			say('Talk it over: two to six AIs answer in rounds, read each other and settle on a result. In T3 Code we found one agent reviewing another, not rounds.', 'nightport.discuss=yes, t3code.discuss=partly'),
			say('A limit for one project, so it can’t use up your whole plan. T3 Code shows use. We found no cap for a project.', 'nightport.usage=yes, t3code.usage=partly'),
			say('Built-in development guides, and notes you approve that every new chat starts with. We found neither in T3 Code.', 'nightport.guides=yes, nightport.notes=yes, t3code.guides=not found, t3code.notes=not found'),
			say('No usage tracking. T3 Code sends usage events without prompts or file contents, and you can turn them off.', 'nightport.telemetry=yes, t3code.telemetry=no, t3code.optout=yes'),
			say('The link to the phone is always encrypted. T3 Code’s direct route at home can be plain HTTP.', 'nightport.encryption=yes, t3code.encryption=partly'),
			say('Search covers archived chats. T3 Code leaves archived threads out.', 'nightport.search=yes, t3code.search=yes')
		],
		same: say(
			'Both are free and open source, keep chats on your computer and need no account there. Both have separate Git copies, one prompt to several AIs, a lead that hands out work, comments on lines, a terminal and dictation.',
			'nightport.price=yes, t3code.price=yes, nightport.license=yes, t3code.license=yes, nightport.where=yes, t3code.where=yes, nightport.account=yes, t3code.account=yes, nightport.worktrees=yes, t3code.worktrees=yes, nightport.sametask=yes, t3code.sametask=yes, nightport.team=yes, t3code.team=yes, nightport.comments=yes, t3code.comments=yes, nightport.terminal=yes, t3code.terminal=yes, nightport.voice=yes, t3code.voice=yes'
		)
	},
	orca: {
		slug: 'orca',
		home: 'https://orca.dev/',
		description: 'Nightport and Orca side by side, each point with its source: agents, bots, phone apps, remote work, approvals, undo, privacy and price.',
		lead: 'Orca takes work from more places and runs it in more places: Slack, Linear, SSH, a cloud machine. Nightport stays on one computer and has models that discuss a plan in rounds, a limit for each project and no tracking.',
		theirs: [
			say('You want to hand out work from Slack, Linear, GitHub or Discord.', 'orca.bots=yes, nightport.bots=no'),
			say('You run many kinds of command line agents.', 'orca.agents=yes, nightport.agents=partly'),
			say('Your code is on a server you reach over SSH, or you want an iPhone app.', 'orca.remote=yes, orca.phone=yes, nightport.remote=no, nightport.phone=partly')
		],
		ours: [
			say('You want several models to discuss a plan in rounds before anyone builds.', 'nightport.discuss=yes, orca.discuss=partly'),
			say('You want to give one task to several AIs in one step and see their test results side by side.', 'nightport.sametask=yes, orca.sametask=partly'),
			say('You want an app that sends no usage data at all.', 'nightport.telemetry=yes, orca.telemetry=no')
		],
		best: [
			say('Talk it over: two to six AIs answer in rounds, read each other and settle on a result. Orca’s bots can share a group chat with one goal. We found no rounds there.', 'nightport.discuss=yes, orca.discuss=partly'),
			say('Try it side by side gives two to four AIs the same task, each in its own copy. In Orca you make a worktree for each agent by hand.', 'nightport.sametask=yes, orca.sametask=partly'),
			say('You can change AI in the middle of a chat. Orca’s Hand Off starts a fresh session with a summary.', 'nightport.switch=yes, orca.switch=partly'),
			say('A limit for one project, so it can’t use up your whole plan. Orca shows limits. We found no cap for a project.', 'nightport.usage=yes, orca.usage=partly'),
			say('Built-in development guides. We found none in Orca.', 'nightport.guides=yes, orca.guides=not found'),
			say('No usage tracking. Orca sends usage events without prompts or code, and you can turn them off.', 'nightport.telemetry=yes, orca.telemetry=no, orca.optout=yes')
		],
		same: say(
			'Both are free and open source, keep chats on your computer, work without an account and encrypt the link to the phone. Both have separate Git copies, a lead that hands out work, comments on lines, a terminal and dictation.',
			'nightport.price=yes, orca.price=yes, nightport.license=yes, orca.license=yes, nightport.where=yes, orca.where=yes, nightport.account=yes, orca.account=yes, nightport.encryption=yes, orca.encryption=yes, nightport.worktrees=yes, orca.worktrees=yes, nightport.team=yes, orca.team=yes, nightport.comments=yes, orca.comments=yes, nightport.terminal=yes, orca.terminal=yes, nightport.voice=yes, orca.voice=yes'
		)
	}
};

/** Every hand-written claim, for the test. @returns {Claim[]} */
export const allClaims = () => [
	...WEAK,
	...Object.values(AHEAD).flat(),
	...Object.values(PAGES).flatMap((p) => [...p.theirs, ...p.ours, ...p.best, p.same])
];
