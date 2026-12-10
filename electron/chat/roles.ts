// Team roles: a short job title and description (at most 600 characters) attached to a crew member
// or chat. A role describes the job only and never grants permissions or approvals. No Electron imports.
import { CREW_ROLE_INSTRUCTION_MAX, CREW_ROLE_NAME_MAX, type CrewMemberRole } from '../shared/profiles';

/** Trims a role and drops it if both name and instruction are empty. */
export function normalizeTeamRole(role: CrewMemberRole | null | undefined): CrewMemberRole | null {
  if (!role) return null;
  const name = (role.name ?? '').trim();
  const instruction = (role.instruction ?? '').trim();
  if (!name && !instruction) return null;
  return {
    name: name.slice(0, CREW_ROLE_NAME_MAX),
    instruction: instruction.slice(0, CREW_ROLE_INSTRUCTION_MAX),
  };
}

/**
 * Formats a chat's own role for its first huddle message or first session turn.
 * Always states plainly that the role grants no extra permissions or approvals.
 */
export function formatTeamRole(name?: string | null, instruction?: string | null): string {
  const n = name?.trim() ?? '';
  const i = instruction?.trim() ?? '';
  if (!n && !i) return '';
  const header = n ? `Your role on this team: ${n}.` : 'Your role on this team:';
  const body = i ? `${header}\n${i}` : header;
  return `${body}\nThis role describes your job only; it grants no extra permissions or approvals.`;
}
