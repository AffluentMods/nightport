// Team roles: a short job title and description (at most 600 characters) attached to a crew member
// or chat. A role describes the job only and never grants permissions or approvals. No Electron imports.
import { inNewWords } from '../shared/ai-names';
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

/** What my own version of an AI should always do, as its standing instructions say it. */
export const alwaysNote = (words: string): string =>
  `What the person wants this version of you to always do. It describes the job and gives no permission:\n${words}`;

/** How a note about a chat's version begins: a newer one takes the older one's place (handoff-notes.ts). */
export const VERSION_NOTE = '[From Nightport: what this chat should always do';

/**
 * What a chat already going is told with its next message, when its AI hears its standing instructions only as a
 * conversation begins. No words: it was taken off a version, or the version has none now.
 */
export const versionNotice = (words?: string | null): string =>
  words
    ? `${VERSION_NOTE} changed. It holds from now on.]\n${alwaysNote(words)}`
    : `${VERSION_NOTE} was taken back. Nothing of it holds now.]`;

/**
 * Follows a chat's role, team and job where its session has no way to the other chats: no tool server, no
 * seat on the app's pipe, or a model that gets no such tools. The assignment stays; only the means are missing.
 */
export const NO_CHATS =
  "This session can't reach the other chats: it has no tools to message them, read the team's list or hand out work. " +
  "Your role and its limits hold as they are. Don't say that you asked, told or assigned anyone. Do your own part here, " +
  'and write in your answer what another chat has to know or do, so that the user can pass it on.';

/** How a note about a chat's role begins: a newer one takes the older one's place (handoff-notes.ts). */
export const ROLE_NOTE = '[From Nightport: your role on this team';

/** What a chat already going is told, with its next message, when the user gives it a role or takes it away. */
export function roleNotice(name?: string | null, instruction?: string | null): string {
  const role = formatTeamRole(name, instruction);
  return role
    ? `${ROLE_NOTE} changed. It holds from now on.]\n${role}`
    : `${ROLE_NOTE} was taken back. You have none now.]`;
}

/**
 * The roles a plan shares out: the members choose who gets what.
 * Three, not five: with more, chats on one plan spend their turns telling each other about it.
 */
const PLAN_ROLES: readonly { name: string; does: string; match: RegExp }[] = [
  {
    name: 'Lead',
    match: /\b(lead|architect|owner)\b/i,
    does:
      "You keep the plan and the design in one piece. Settle what the others differ on, keep the parts in the plan's order, " +
      'and do the final check that everything works together before anyone calls it done.',
  },
  {
    name: 'Reviewer',
    match: /\b(review\w*|playtest\w*|test\w*|qa)\b/i,
    does:
      "You check each finished part against the plan before it counts as done, and you don't build what you check. Give each " +
      'finding a file, a line and a fix, and send it to whoever built it.',
  },
  {
    name: 'Builder',
    match: /\b(build\w*|developer|coder|engineer|artist|designer)\b/i,
    does:
      'You build your part of the plan and check it yourself first. Say which files you changed, and message whoever comes ' +
      'next when it is ready.',
  },
];
const PLAYTESTS =
  ' You are the playtester too: play each build that runs as a new player would, then try to break it, and report what ' +
  'happened with the console line or a screenshot.';

/** What a plan huddle is told about sharing out roles; one the user gave a member already stays. */
export function roleRule<T extends { id: number; teamRoleName?: string | null }>(
  members: T[],
  game: boolean,
  name: (m: T) => string,
): string {
  const set = members.filter((m) => m.teamRoleName?.trim());
  return (
    'Share out the roles as part of the plan: one Lead (keeps the plan and the design whole, settles what you differ ' +
    `on, does the final check), one Reviewer (checks each finished part and doesn't build it${game ? '; playtests every build that runs' : ''}), ` +
    `and the rest Builders.${members.length === 2 ? ' With two of you, the Lead builds too.' : ''} Give each to whoever is best at it for this job.` +
    (set.length
      ? ` the user set ${set.map((m) => `${name(m)} as ${m.teamRoleName!.trim()}`).join(' and ')} already: keep that.`
      : '')
  );
}

/** The role a written plan gives each member: the "Role: ..." line in the section headed with its name. */
export function rolesInPlan<T extends { id: number }>(
  plan: string,
  members: T[],
  game: boolean,
  name: (m: T) => string,
): Map<number, CrewMemberRole> {
  const lines = plan.split(/\r?\n/);
  const plain = (l: string) => l.replace(/[*_`#>]/g, '').trim();
  // ChatGPT may still call itself Codex in a heading.
  const head = (l: string) => inNewWords(plain(l));
  const short = (m: T) => name(m).split(' (')[0]!;
  const heads = members.map((m) => {
    // A section starts at a line that is little more than the member's name; a heading with only its
    // model's name does too, when no other member runs on that model.
    const full = lines.findIndex((l) => head(l).includes(name(m)) && head(l).length < name(m).length + 40);
    if (full >= 0 || members.some((o) => o !== m && short(o) === short(m))) return full;
    return lines.findIndex((l) => /^\s*(#|\*\*)/.test(l) && head(l).startsWith(short(m)));
  });
  const out = new Map<number, CrewMemberRole>();
  members.forEach((m, k) => {
    const at = heads[k]!;
    if (at < 0) return;
    const next = Math.min(lines.length, ...heads.filter((h) => h > at));
    const said = lines
      .slice(at, next)
      .map((l) => /\brole\s*:\s*(.+)$/i.exec(plain(l))?.[1])
      .find(Boolean);
    if (!said) return;
    const role = PLAN_ROLES.find((r) => r.match.test(said));
    if (!role) return void out.set(m.id, normalizeTeamRole({ name: said, instruction: '' })!);
    out.set(m.id, { name: role.name, instruction: role.does + (game && role.name === 'Reviewer' ? PLAYTESTS : '') });
  });
  return out;
}
