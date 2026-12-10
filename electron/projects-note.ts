// Every model knows where my projects are, so "check zestssh" works from any chat: the list goes in
// the preamble, and Claude, Codex and Gemini may read those folders (never change them without my
// approval). No Electron imports.
import type { Project } from './shared/types';

/** At most this many projects are listed. */
const MAX = 60;

/** The note for a chat in `currentId`'s project: every other project of mine, by name and folder. */
export function projectsNote(projects: readonly Project[], currentId: number, skipIds: readonly number[] = []): string {
  const others = projects.filter((p) => p.id !== currentId && !skipIds.includes(p.id)).slice(0, MAX);
  if (!others.length) return '';
  return [
    "affluent's other projects on this PC. When affluent names one, its code is in that folder, and you may read it " +
      "without asking. It isn't this chat's project: don't change anything there unless affluent asks.",
    ...others.map((p) => `- ${p.name}: ${p.path}`),
  ].join('\n');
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
 * How to find things fast: the knowledge graph tools. Tier 1 (Local) models have only project_brief;
 * everyone else has all four.
 */
export function graphNote(tier: number | undefined): string {
  if (tier === 1)
    return 'Before working on one of these projects, call project_brief with its name: its docs, recent chats and the files changed most, in one read.';
  return (
    "Nightport's knowledge graph links every project, chat, project doc, vault note and changed file. To get context fast: " +
    'project_brief <project> for one project in one call, graph_map for everything, graph_find to search, and graph_node <id> to open a node and follow its links. ' +
    "For a project's written rules, decisions and notes (its Markdown cards): brain_get_index <project> for the short index, brain_search to find one, brain_read_cards for the two to four you need. They stay inside that project unless you ask for more."
  );
}
