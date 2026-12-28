// Which job in a game's studio fits a chat I have, from its role, its title, its tasks and what I asked it. Words are
// counted on this PC: no model is asked, and nothing is sent anywhere. No Electron imports.
import type { StudioChat, StudioRoleId } from '../shared/game-studio';

const WORDS: Record<StudioRoleId, RegExp> = {
  developer: /\b(software|refactor|implementation)\b/i,
  desktop: /\b(desktop|electron|tauri|installer)\b/i,
  mobile: /\b(ios|android|flutter|mobile|swiftui)\b/i,
  frontend: /\b(frontend|website|html|css|react|svelte)\b/i,
  backend: /\b(backend|api|server|database)\b/i,
  platform: /\b(devops|infrastructure|observability|deployment)\b/i,
  data: /\b(analytics|etl|data pipeline|warehouse)\b/i,
  model: /\b(llm|rag|embeddings|inference|model evaluation)\b/i,
  tooling: /\b(cli|sdk|developer tools)\b/i,
  qa: /\b(qa|testing|tests|regressions?)\b/i,
  xr: /\b(vr|ar|xr|headset|openxr)\b/i,
  'mobile-game': /\b(mobile game|touch controls|thermal)\b/i,
  luau: /\b(luau|rojo|roblox)\b/i,
  'studio-lead': /\b(lead|director|producer|architect\w*|roadmap|milestones?|game plan)\b/i,
  gameplay:
    /\b(gameplay|combat|weapons?|enem(y|ies)|abilit(y|ies)|movement|jump(ing)?|player controller|ai behaviou?r|hit ?box(es)?|damage|input)\b/i,
  world:
    /\b(worlds?|levels?|maps?|terrain|landscape|lighting|environments?|level design|foliage|scenes?|dungeons?|biomes?)\b/i,
  'artist-3d': /\b(3d|mesh(es)?|models? (a|the)|blender|textures?|materials?|topology|uvs?|sculpt\w*|props?|lods?)\b/i,
  animator: /\b(animat\w+|rig(s|ged|ging)?|skelet(on|al)\w*|blend ?(space|tree)s?|montages?|mocap|retarget\w*)\b/i,
  'ui-ux': /\b(ui|ux|hud|menus?|widgets?|inventory screen|settings screen|buttons?|fonts?)\b/i,
  vfx: /\b(vfx|particles?|niagara|shaders?|post ?process\w*|explosions?|visual effects?)\b/i,
  audio: /\b(audio|sounds?|music|sfx|ambien(ce|t)|metasounds?|footsteps?|voice ?lines?|mix(ing)?)\b/i,
  systems:
    /\b(econom(y|ic)|progression|balanc(e|ing)|loot|currenc(y|ies)|xp|levell?ing|difficulty|crafting|upgrades?)\b/i,
  performance:
    /\b(performance|fps|frame ?(rate|time)s?|optimi[sz]\w+|draw calls?|profil(er|ing)|memory use|stutter\w*|hitch(es)?)\b/i,
  reviewer: /\b(review\w*|code review|audits?)\b/i,
  playtester: /\b(play ?test\w*|qa|testers?|regressions?|test the (game|build)|repro\w*)\b/i,
};
const ROLES = Object.keys(WORDS) as StudioRoleId[];

/** What a chat is judged by. */
export interface Evidence {
  chatId: number;
  title: string;
  /** Its role's name, and the job its team's lead gave it. */
  called: string[];
  /** It leads a team that is going. */
  leads: boolean;
  /** I picked it to lead the project. */
  picked?: boolean;
  tasks: string[];
  /** The latest things I asked it. */
  asked: string[];
}

type Suggestion = NonNullable<StudioChat['suggestion']>;

function one(e: Evidence, roles: readonly StudioRoleId[]): { s: Suggestion; score: number } | null {
  if (e.picked) return { s: { roleId: 'studio-lead', sure: 'high', reason: 'You picked it to lead.' }, score: 2000 };
  if (e.leads)
    return { s: { roleId: 'studio-lead', sure: 'high', reason: 'It leads your team already.' }, score: 1000 };
  // The most telling first: "Animation reviewer" is a reviewer, so the last word of a name counts most.
  for (const name of e.called) {
    const hits = roles.map((r) => ({ r, at: name.search(WORDS[r]) })).filter((h) => h.at >= 0);
    const hit = hits.sort((a, b) => b.at - a.at)[0];
    if (hit) return { s: { roleId: hit.r, sure: 'high', reason: `Its role is "${name}".` }, score: 500 };
  }
  const score = new Map<StudioRoleId, { n: number; title: boolean; tasks: number; asked: number }>();
  for (const r of roles) {
    const title = WORDS[r].test(e.title);
    const tasks = e.tasks.filter((t) => WORDS[r].test(t)).length;
    const asked = e.asked.filter((t) => WORDS[r].test(t)).length;
    const n = (title ? 6 : 0) + tasks * 3 + asked;
    if (n) score.set(r, { n, title, tasks, asked });
  }
  const [first, second] = [...score].sort((a, b) => b[1].n - a[1].n);
  if (!first) return null;
  const [roleId, got] = first;
  const clear = !second || got.n >= second[1].n * 1.5;
  const reason = got.title
    ? 'Its title says so.'
    : got.tasks
      ? `${got.tasks} of its tasks ${got.tasks === 1 ? 'was' : 'were'} about it.`
      : `${got.asked} of the last ${e.asked.length} things you asked it ${got.asked === 1 ? 'was' : 'were'} about it.`;
  const sure = clear && (got.title || got.n >= 6) ? 'medium' : 'low';
  // A word or two in a long talk says nothing.
  if (!got.title && !got.tasks && got.asked < 3) return null;
  return { s: { roleId, sure, reason }, score: got.n };
}

/**
 * A job for each chat it can tell one for. Each job goes to the chat that fits it best; another that fits the same
 * one is only a guess, so I decide. With nobody to lead, the chat I use most is offered, as a guess too.
 */
export function suggestRoles(
  chats: readonly Evidence[],
  taken: ReadonlySet<StudioRoleId>,
  roles: readonly StudioRoleId[] = ROLES,
): Map<number, Suggestion> {
  const found = chats.flatMap((e) => {
    const f = one(e, roles);
    return f ? [{ id: e.chatId, ...f }] : [];
  });
  const out = new Map<number, Suggestion>();
  const has = new Set(taken);
  for (const { id, s } of found.sort((a, b) => b.score - a.score || a.id - b.id)) {
    out.set(
      id,
      has.has(s.roleId) ? { ...s, sure: 'low', reason: `${s.reason} Another chat fits that job better.` } : s,
    );
    has.add(s.roleId);
  }
  if (!has.has('studio-lead')) {
    const most = chats
      .filter((c) => !out.has(c.chatId) && c.asked.length >= 5)
      .sort((a, b) => b.asked.length - a.asked.length)[0];
    if (most) out.set(most.chatId, { roleId: 'studio-lead', sure: 'low', reason: 'You talk to it the most.' });
  }
  return out;
}
