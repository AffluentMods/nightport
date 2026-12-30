// What a chat is told at its start of my projects and of Nightport's own tools, by what its model can really
// do. "Check skylark" works from any chat: Claude, Codex and Gemini get each project's folder and may read it
// (never change it without my approval), the others its name alone. No Electron imports.
import { isEditorProvider, roleLine } from './editors';
import { TRUST_RULES, tierLine } from './providers/tier2';
import type { Project, ProviderId } from './shared/types';

/** At most this many projects are listed. */
const MAX = 60;

/**
 * The note for a chat in `currentId`'s project: every other project of mine. By name and folder for a model
 * that can open the folders (`canRead`); by name only for one that can't, so it is promised nothing and no
 * path of this PC goes to it.
 */
export function projectsNote(
  projects: readonly Project[],
  currentId: number,
  skipIds: readonly number[] = [],
  canRead = true,
): string {
  const others = projects.filter((p) => p.id !== currentId && !skipIds.includes(p.id)).slice(0, MAX);
  if (!others.length) return '';
  if (!canRead)
    return (
      `the user's other projects, by name: ${others.map((p) => p.name).join(', ')}. They aren't this chat's project, ` +
      "and you can't open their files from here."
    );
  return [
    "the user's other projects on this PC. When the user names one, its code is in that folder, and you may read it " +
      "without asking. It isn't this chat's project: don't change anything there unless the user asks.",
    ...others.map((p) => `- ${p.name}: ${p.path}`),
  ].join('\n');
}

/**
 * What every chat is told at its start, whatever tools its session gets: about me and my rules, my projects,
 * and its part. It names no tool of Nightport's; those are in toolNote.
 */
export function startText(o: {
  memory: string;
  projects: readonly Project[];
  currentId: number;
  skipIds?: readonly number[];
  provider: ProviderId;
  editor: boolean;
  tier: number | undefined;
  lab?: string;
}): string {
  const reads = isEditorProvider(o.provider);
  return [
    o.memory,
    // Chats itself isn't a project (skipIds).
    projectsNote(o.projects, o.currentId, o.skipIds, reads),
    // Claude, Gemini and Codex are told what I let them do, not a tier; local models keep Tier 1's.
    reads ? `${TRUST_RULES}\n\n${roleLine(o.provider, o.editor)}` : tierLine(o.tier),
    o.lab ?? '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** The other projects' folders a chat's model may read. */
export function otherProjectFolders(
  projects: readonly Project[],
  currentId: number,
  skipIds: readonly number[] = [],
): string[] {
  return projects
    .filter((p) => p.id !== currentId && !skipIds.includes(p.id))
    .slice(0, MAX)
    .map((p) => p.path);
}

/**
 * Which of Nightport's own search and reading tools a chat's model has: all of them (Claude, Codex and
 * Gemini), the answer tier's few (Tier 1: search_vault and project_brief, but no graph, Brain or
 * read_note), or none (a model profile, or a model no tools were given to).
 */
export type ToolReach = 'all' | 'answers' | 'none';
export const toolReach = (provider: ProviderId, tier: number | undefined): ToolReach =>
  isEditorProvider(provider) ? 'all' : tier === 1 ? 'answers' : 'none';

/** Which of Nightport's tools a session really got. */
export interface SessionHas {
  /** Its tool server: the vault, the graph, the Brain. */
  tools: boolean;
  /** The other chats and what goes with them (list_chats to ask_assistant). They need the server too. */
  chats?: boolean;
  /** The local model, for quick jobs. */
  askLocal?: boolean;
}

const ASK_LOCAL_LINE =
  'Quick text jobs a small local model does well (summaries, rewording, sorting) can go to ask_local.';
const CHATS_LINE =
  'You can work with the other chats in this project or sidebar folder: list_chats shows them and message_chat asks one and waits for its answer. When you need help from a chat on something else (how another app does it, say), list_chats with others true shows the rest. usage shows how much of each plan is used. remind_me wakes this chat later, rename_chat retitles it. submit_for_review hands finished work (a design doc, a build, an asset) in to the review feed; the verdict comes back here.';
const MCP_RULE = 'To install or sign in to an MCP tool server, never run claude mcp add or login in a shell: ';

/**
 * What a chat is told of Nightport's tools. The session says which it got (StartOptions.toolNote), so it
 * stays apart from the rest a chat is told at its start.
 */
export function toolNote(
  provider: ProviderId,
  tier: number | undefined,
  knowledgeBase: (how: 'read' | 'search') => string,
  has: SessionHas,
): string {
  const reach = toolReach(provider, tier);
  if (reach === 'none') return '';
  if (reach === 'answers') return has.tools ? [knowledgeBase('search'), graphNote(1)].filter(Boolean).join('\n\n') : '';
  const chats = has.tools && has.chats;
  const work = [
    has.tools && has.askLocal ? ASK_LOCAL_LINE : '',
    chats ? CHATS_LINE : '',
    MCP_RULE +
      (chats
        ? 'call ask_assistant instead so the user can approve and finish browser sign-in in Ask Nightport.'
        : 'ask the user to add it in Settings instead.'),
  ];
  return [work.filter(Boolean).join(' '), ...(has.tools ? [knowledgeBase('read'), graphNote(undefined)] : [])]
    .filter(Boolean)
    .join('\n\n');
}

/**
 * How to find things fast: the knowledge graph tools. Tier 1 (Local) models have only project_brief;
 * Claude, Codex and Gemini have all of them.
 */
export function graphNote(tier: number | undefined): string {
  if (tier === 1)
    return 'Before working on a project, call project_brief with its name: its docs, recent chats and the files changed most, in one read.';
  return (
    "Nightport's knowledge graph links every project, chat, project doc, vault note and changed file. To get context fast: " +
    'project_brief <project> for one project in one call, graph_map for everything, graph_find to search, and graph_node <id> to open a node and follow its links. ' +
    "For a project's written rules, decisions and notes (its Markdown cards): brain_get_index <project> for the short index, brain_search to find one, brain_read_cards for the two to four you need. They stay inside that project unless you ask for more."
  );
}
