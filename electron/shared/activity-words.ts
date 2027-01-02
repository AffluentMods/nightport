// What a chat is doing, in words: the desktop's Tasks and the phone say the same. No Node imports: the
// page reads it too.
import type { TurnActivity } from './types';

const TOOL_WORDS: Record<string, string> = {
  Bash: 'Running a command',
  PowerShell: 'Running a command',
  Read: 'Reading a file',
  Write: 'Writing a file',
  Edit: 'Editing a file',
  MultiEdit: 'Editing a file',
  NotebookEdit: 'Editing a notebook',
  Patch: 'Editing files',
  Glob: 'Finding files',
  Grep: 'Searching the code',
  WebFetch: 'Reading a web page',
  WebSearch: 'Searching the web',
  Agent: 'Working with a subagent',
  Task: 'Working with a subagent',
  Workflow: 'Starting a workflow',
  Skill: 'Reading a skill',
  ToolSearch: 'Loading its tools',
  TodoWrite: 'Updating its to-do list',
  Shell: 'Running a command',
  mcp__switchboard__list_files: 'Finding files',
  mcp__switchboard__read_file: 'Reading a file',
  mcp__switchboard__search_files: 'Searching the code',
  mcp__switchboard__git_look: 'Looking at git',
  mcp__switchboard__search_vault: 'Searching the vault',
  mcp__switchboard__read_note: 'Reading a note',
  mcp__switchboard__graph_map: 'Looking at the map',
  mcp__switchboard__graph_find: 'Searching the map',
  mcp__switchboard__graph_node: 'Reading from the map',
  mcp__switchboard__project_brief: 'Reading a project brief',
  graph_map: 'Looking at the map',
  mcp__switchboard__update_memory: 'Updating your memory',
  mcp__switchboard__save_skill: 'Saving a skill',
  mcp__switchboard__skills: 'Looking at the skills',
  mcp__switchboard__dev_knowledge: 'Looking up development knowledge',
  dev_knowledge: 'Looking up development knowledge',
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
  mcp__switchboard__game_state: 'Looking at the game checks',
  mcp__switchboard__run_game_checks: 'Running the game checks',
  mcp__switchboard__game_proof: 'Looking at what the work has to show',
  mcp__lab__list_tools: "Listing the lab's tools",
  mcp__lab__run_tool: 'Looking something up in the lab',
  search_vault: 'Searching the vault',
  search_history: 'Searching earlier chats',
  propose_handoff: 'Proposing a handoff',
};

/** A server's tool (mcp__brave_search__web_search) by its own name; server names may hold an underscore. */
export const toolWords = (tool: string) => TOOL_WORDS[tool] ?? `Using ${tool.replace(/^mcp__.+?__/, '')}`;

/** "24 min", "1 h 5 min", "3 days". */
export function howLong(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return 'under a minute';
  const rest = min % 60;
  if (min < 60) return `${min} min`;
  const hours = Math.floor(min / 60);
  return hours < 48 ? `${hours} h${rest ? ` ${rest} min` : ''}` : `${Math.floor(hours / 24)} days`;
}

/** What is said of a turn that gives no sign any more, wherever it else says what the chat works on. */
export const quietWords = (since: number, now = Date.now()) => `Nothing new for ${howLong(Math.max(0, now - since))}`;

export function activityWords(a: TurnActivity, now = Date.now()): string {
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
    case 'quiet':
      return quietWords(a.since, now);
  }
}
