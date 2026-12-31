// The lead of a project as the desktop's sidebar has it, for whoever asks from outside: a phone
// (service.ts) or another PC (electron/computers). The rule itself is in shared/project-lead.ts; this
// only finds the lead a workspace setup made, when nothing else says who leads. No Electron imports.
import type { StudioStatus } from '../shared/game-studio';
import { leadOfProject } from '../shared/project-lead';
import type { Chat, Project, Team } from '../shared/types';

/**
 * `chats`: every chat of the project, before any is left out: one that is alone only because the
 * others were hidden doesn't lead. `studios` looks into every project, so it is asked only when needed.
 */
export async function resolveLead(
  project: Pick<Project, 'id' | 'leadChatId' | 'general'>,
  chats: readonly Chat[],
  teams: readonly Team[],
  studios: () => Promise<StudioStatus[]>,
): Promise<number | null> {
  if (project.general) return null;
  const lead = leadOfProject(project, chats, teams, null);
  if (lead || chats.length < 2) return lead?.id ?? null;
  const made = (await studios())
    .find((x) => x.projectId === project.id)
    ?.members.find((m) => m.roleId === 'studio-lead');
  return leadOfProject(project, chats, teams, made?.chatId)?.id ?? null;
}
