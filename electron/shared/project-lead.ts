// Which chat leads a project: the one its row in the sidebar opens, and the one that hears what the
// others finish. The window and the main process both ask here, so they never name two. No imports
// that run: types only.
import type { Chat, Project, Team } from './types';

type LeadChat = Pick<Chat, 'id' | 'projectId' | 'helperOf'>;

/**
 * The chat I picked, else the lead of the project's team, else the lead its workspace setup made,
 * else its only chat. Two teams with a lead each say nothing about the project, so then nobody leads
 * until I pick. A name never counts ("Lead" can be any chat), and a chat of another project never does.
 */
export function leadOfProject<C extends LeadChat>(
  project: Pick<Project, 'id' | 'leadChatId'>,
  chats: readonly C[],
  teams: readonly Pick<Team, 'projectId' | 'leadChatId'>[],
  studioLead: number | null | undefined,
): C | null {
  const mine = chats.filter((c) => c.projectId === project.id && !c.helperOf);
  const here = (id: number | null | undefined) => (id ? (mine.find((c) => c.id === id) ?? null) : null);
  const chosen = here(project.leadChatId);
  if (chosen) return chosen;
  const led = new Set(teams.filter((t) => t.projectId === project.id).flatMap((t) => here(t.leadChatId) ?? []));
  if (led.size === 1) return [...led][0]!;
  if (led.size > 1) return null;
  return here(studioLead) ?? (mine.length === 1 ? mine[0]! : null);
}
