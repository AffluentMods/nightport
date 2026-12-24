// Times, durations and activity in words, as the writing rules ask ("4 minutes", not "4m").
import type { TurnActivity } from '../electron/shared/types';

/** "45 seconds", "4 minutes", "1 hour 5 minutes". */
export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  if (s < 60) return plural(s, 'second');
  const m = Math.floor(s / 60);
  if (m < 60) return plural(m, 'minute');
  const h = Math.floor(m / 60);
  return m % 60 ? `${plural(h, 'hour')} ${plural(m % 60, 'minute')}` : plural(h, 'hour');
}

const TOOL_WORDS: Record<string, string> = {
  Bash: 'Running a command',
  Read: 'Reading a file',
  Write: 'Writing a file',
  Edit: 'Editing a file',
  MultiEdit: 'Editing a file',
  NotebookEdit: 'Editing a notebook',
  Glob: 'Finding files',
  Grep: 'Searching the code',
  WebFetch: 'Reading a web page',
  WebSearch: 'Searching the web',
  Agent: 'Working with a subagent',
  Task: 'Working with a subagent',
  TodoWrite: 'Updating its to-do list',
  Shell: 'Running a command',
  mcp__switchboard__search_vault: 'Searching the vault',
  mcp__switchboard__read_note: 'Reading a note',
  mcp__switchboard__graph_map: 'Looking at the map',
  mcp__switchboard__graph_find: 'Searching the map',
  mcp__switchboard__graph_node: 'Reading from the map',
  mcp__switchboard__project_brief: 'Reading a project brief',
  graph_map: 'Looking at the map',
  mcp__switchboard__update_memory: 'Updating your memory',
  mcp__switchboard__save_skill: 'Saving a skill',
  update_memory: 'Updating your memory',
  save_skill: 'Saving a skill',
  graph_find: 'Searching the map',
  graph_node: 'Reading from the map',
  project_brief: 'Reading a project brief',
  mcp__switchboard__search_history: 'Searching earlier chats',
  mcp__switchboard__get_chat: 'Reading an earlier chat',
  mcp__switchboard__propose_note: 'Proposing a note',
  mcp__switchboard__ask_local: 'Asking the local model',
  mcp__switchboard__make_image: 'Making an image',
  mcp__switchboard__list_chats: 'Looking at the other chats',
  mcp__switchboard__message_chat: 'Asking another chat',
  mcp__switchboard__message_queue: 'Checking waiting messages',
  mcp__switchboard__usage: 'Checking usage',
  mcp__switchboard__remind_me: 'Setting a reminder',
  mcp__switchboard__rename_chat: 'Renaming this chat',
  mcp__switchboard__submit_for_review: 'Handing work in for review',
  submit_for_review: 'Handing work in for review',
  mcp__switchboard__start_helper: 'Starting a helper',
  mcp__switchboard__start_huddle: 'Starting a huddle',
  mcp__switchboard__team_work: "Working on the team's list",
  mcp__lab__list_tools: "Listing the lab's tools",
  mcp__lab__run_tool: 'Looking something up in the lab',
  search_vault: 'Searching the vault',
  search_history: 'Searching earlier chats',
  propose_handoff: 'Proposing a handoff',
};

/** A server's tool (mcp__brave_search__web_search) by its own name; server names may hold an underscore. */
export const toolWords = (tool: string) => TOOL_WORDS[tool] ?? `Using ${tool.replace(/^mcp__.+?__/, '')}`;

/** What a finished step did, once and several times ("{n}" is the count). Same-kind tools share one. */
const DONE_WORDS: Record<string, [string, string]> = {
  Bash: ['ran a command', 'ran {n} commands'],
  Shell: ['ran a command', 'ran {n} commands'],
  Read: ['read a file', 'read {n} files'],
  Write: ['wrote a file', 'wrote {n} files'],
  Edit: ['edited a file', 'edited {n} files'],
  MultiEdit: ['edited a file', 'edited {n} files'],
  NotebookEdit: ['edited a notebook', 'edited {n} notebooks'],
  Glob: ['looked for files', 'looked for files {n} times'],
  Grep: ['searched the code', 'searched the code {n} times'],
  WebFetch: ['read a web page', 'read {n} web pages'],
  WebSearch: ['searched the web', 'searched the web {n} times'],
  Agent: ['worked with a subagent', 'worked with {n} subagents'],
  Task: ['worked with a subagent', 'worked with {n} subagents'],
  TodoWrite: ['updated its to-do list', 'updated its to-do list'],
  ToolSearch: ['loaded its tools', 'loaded its tools'],
  search_vault: ['searched the vault', 'searched the vault {n} times'],
  read_note: ['read a note', 'read {n} notes'],
  graph_map: ['looked at the map', 'looked at the map {n} times'],
  update_memory: ['updated your memory', 'updated your memory {n} times'],
  save_skill: ['saved a skill', 'saved {n} skills'],
  graph_find: ['searched the map', 'searched the map {n} times'],
  graph_node: ['read from the map', 'read {n} things from the map'],
  project_brief: ['read a project brief', 'read {n} project briefs'],
  search_history: ['searched earlier chats', 'searched earlier chats {n} times'],
  get_chat: ['read an earlier chat', 'read {n} earlier chats'],
  propose_note: ['proposed a note', 'proposed {n} notes'],
  ask_local: ['asked the local model', 'asked the local model {n} times'],
  make_image: ['made an image', 'made {n} images'],
  list_chats: ['looked at the other chats', 'looked at the other chats'],
  message_chat: ['asked another chat', 'asked other chats {n} times'],
  message_queue: ['checked waiting messages', 'checked waiting messages {n} times'],
  usage: ['checked usage', 'checked usage {n} times'],
  remind_me: ['set a reminder', 'set {n} reminders'],
  rename_chat: ['renamed this chat', 'renamed this chat {n} times'],
  submit_for_review: ['handed work in for review', 'handed {n} things in for review'],
  start_helper: ['started a helper', 'started {n} helpers'],
  start_huddle: ['started a huddle', 'started {n} huddles'],
  team_work: ["worked on the team's list", "worked on the team's list {n} times"],
  list_tools: ["listed the lab's tools", "listed the lab's tools"],
  run_tool: ['looked something up in the lab', 'looked things up in the lab {n} times'],
  lab_tool: ['looked something up in the lab', 'looked things up in the lab {n} times'],
  propose_handoff: ['proposed a handoff', 'proposed {n} handoffs'],
};

/** Nightport's own tools and the lab keep their words; another server's tool goes by its name. */
const doneKey = (tool: string) => {
  const m = /^mcp__(.+?)__(.+)$/.exec(tool);
  if (!m) return tool;
  return m[1] === 'switchboard' || m[1] === 'lab' ? m[2]! : tool;
};

/**
 * A run of steps in a few words, as Claude's app sums them up: "Searched the web, read 2 web
 * pages". Kinds in the order they first ran; past three, the rest are counted.
 */
export function stepsWords(tools: string[]): string {
  const counts = new Map<string, number>();
  for (const t of tools) {
    const k = doneKey(t);
    const words = DONE_WORDS[k];
    const key = words ? words[0] : k;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const phrases = [...counts].map(([key, n]) => {
    const words = Object.values(DONE_WORDS).find((w) => w[0] === key);
    if (words) return n === 1 ? words[0] : words[1].replace('{n}', String(n));
    const name = key.replace(/^mcp__.+?__/, '');
    return n === 1 ? `used ${name}` : `used ${name} ${n} times`;
  });
  const shown = phrases.slice(0, 3);
  const more = phrases.length - shown.length;
  const text = shown.join(', ') + (more > 0 ? `, and ${more} more kind${more === 1 ? '' : 's'} of step` : '');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function activityWords(a: TurnActivity): string {
  switch (a.kind) {
    case 'starting':
      return 'Starting';
    case 'thinking':
      return 'Thinking';
    case 'writing':
      return 'Writing a reply';
    case 'tool':
      return toolWords(a.tool);
    case 'waiting':
      return `Waiting for your OK to use ${a.tool}`;
  }
}

/** "just now", "4 minutes ago", "at 7:52 PM". */
export function checkedWords(t: number, now = Date.now()): string {
  const m = Math.floor((now - t) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'} ago`;
  return `at ${new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
}

/** "resets at 9:00 PM", "resets tomorrow at 9:30 AM", "resets Sunday at 9:30 AM". */
export function resetWords(iso: string | null, now = Date.now()): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const d = new Date(t);
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days <= 0) return `resets at ${time}`;
  if (days === 1) return `resets tomorrow at ${time}`;
  return `resets ${d.toLocaleDateString(undefined, { weekday: 'long' })} at ${time}`;
}

/** The context ring and the limit bars: amber from 80%, red from 95%. */
export function contextLevel(pct: number): 'ok' | 'warn' | 'danger' {
  return pct >= 95 ? 'danger' : pct >= 80 ? 'warn' : 'ok';
}
