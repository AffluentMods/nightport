// Which job in a workspace fits a chat I have, from its role, its title, the folders it actually edited most,
// its tasks and what I asked it. Words and paths are counted locally with bounded evidence: no model is asked,
// and nothing is sent anywhere. No Electron imports.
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

interface PathRule {
  /** Folder segment names that strongly indicate this role. */
  dirs: ReadonlySet<string>;
  /** Lowercased file-stem tokens (after splitting CamelCase and separators). */
  stems?: ReadonlySet<string>;
  /** Lowercased file extensions (with leading dot). */
  exts?: ReadonlySet<string>;
}

/** Shared housekeeping or root config files that any chat may touch without implying a specialist role. */
const HOUSEKEEPING_FILES = new Set([
  'handoff.md',
  'readme.md',
  'agents.md',
  'claude.md',
  'gemini.md',
  'changelog.md',
  'license',
  'license.md',
  'package.json',
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'cargo.lock',
  'pubspec.lock',
  '.gitignore',
  '.editorconfig',
  'tsconfig.json',
]);

/** Path tokens indicating LLM/ML work so `ai/` folders inside ML repos map to `model` instead of game `gameplay`. */
const ML_TOKENS = new Set([
  'llm',
  'llms',
  'rag',
  'embedding',
  'embeddings',
  'prompt',
  'prompts',
  'inference',
  'eval',
  'evals',
  'tokenizer',
  'weights',
  'finetune',
  'training',
  'openai',
  'anthropic',
  'ollama',
]);

/** Max counted touches per unique file path so repeatedly editing one file never outweighs a whole folder. */
const MAX_TOUCHES_PER_FILE = 3;
/** Max file entries inspected per chat to keep scoring strictly bounded. */
const MAX_EVIDENCE_FILES = 200;

const PATH_RULES: Partial<Record<StudioRoleId, PathRule>> = {
  gameplay: {
    dirs: new Set([
      'ai',
      'combat',
      'weapon',
      'weapons',
      'enemy',
      'enemies',
      'ability',
      'abilities',
      'movement',
      'locomotion',
      'gameplay',
      'player',
      'character',
      'characters',
      'npc',
      'npcs',
      'boss',
      'bosses',
      'behavior',
      'behaviors',
      'behaviortrees',
      'bt',
      'hitbox',
      'hitboxes',
      'damage',
      'projectile',
      'projectiles',
      'input',
      'controls',
    ]),
    stems: new Set([
      'combat',
      'weapon',
      'weapons',
      'enemy',
      'enemies',
      'ability',
      'abilities',
      'movement',
      'gameplay',
      'bttask',
      'btservice',
      'btdecorator',
      'blackboard',
      'hitbox',
      'damage',
      'projectile',
      'npc',
      'boss',
      'ai',
    ]),
  },
  world: {
    dirs: new Set([
      'map',
      'maps',
      'level',
      'levels',
      'world',
      'worlds',
      'scene',
      'scenes',
      'terrain',
      'landscape',
      'environment',
      'environments',
      'lighting',
      'foliage',
      'dungeon',
      'dungeons',
      'biome',
      'biomes',
      'zone',
      'zones',
    ]),
    exts: new Set(['.umap', '.unity', '.tscn']),
  },
  'artist-3d': {
    dirs: new Set([
      'mesh',
      'meshes',
      'staticmeshes',
      '3d',
      'texture',
      'textures',
      'material',
      'materials',
      'props',
      'sculpts',
      'blender',
      'models',
    ]),
    exts: new Set(['.glb', '.gltf', '.fbx', '.obj', '.blend', '.dae', '.spp', '.sbsar', '.tga', '.exr']),
  },
  animator: {
    dirs: new Set([
      'anim',
      'anims',
      'animation',
      'animations',
      'rig',
      'rigs',
      'rigging',
      'skeleton',
      'skeletons',
      'montage',
      'montages',
      'mocap',
      'blendspaces',
    ]),
    stems: new Set(['anim', 'animation', 'montage', 'rig', 'skeleton', 'blendspace', 'retarget']),
  },
  'ui-ux': {
    dirs: new Set(['ui', 'ux', 'hud', 'menu', 'menus', 'widget', 'widgets', 'umg', 'slate', 'fonts']),
    stems: new Set(['hud', 'widget', 'menu', 'tooltip', 'crosshair', 'minimap', 'healthbar']),
  },
  vfx: {
    dirs: new Set(['vfx', 'particle', 'particles', 'niagara', 'shader', 'shaders', 'fx', 'effects', 'postprocess']),
    exts: new Set(['.hlsl', '.glsl', '.wgsl', '.frag', '.vert', '.usf', '.ush']),
  },
  audio: {
    dirs: new Set([
      'audio',
      'sound',
      'sounds',
      'sfx',
      'music',
      'ambience',
      'ambient',
      'metasounds',
      'voice',
      'vo',
      'fmod',
      'wwise',
    ]),
    stems: new Set(['audio', 'sound', 'sfx', 'music', 'ambience', 'footstep', 'footsteps', 'metasound']),
    exts: new Set(['.wav', '.ogg', '.mp3', '.flac', '.bank']),
  },
  systems: {
    dirs: new Set([
      'economy',
      'progression',
      'balance',
      'loot',
      'crafting',
      'upgrades',
      'quest',
      'quests',
      'datatables',
      'tuning',
      'systems',
    ]),
    stems: new Set(['economy', 'progression', 'balance', 'loot', 'crafting', 'inventory', 'quest']),
  },
  performance: {
    dirs: new Set(['performance', 'perf', 'profiling', 'profiler', 'benchmark', 'benchmarks', 'optimization', 'lod']),
    stems: new Set(['profiler', 'benchmark', 'perf', 'lod']),
  },
  playtester: {
    dirs: new Set(['playtest', 'playtests', 'qa', 'automation', 'tests', 'test', 'e2e']),
    stems: new Set(['playtest', 'playtests']),
  },
  qa: {
    dirs: new Set(['tests', 'test', '__tests__', 'e2e', 'specs', 'qa', 'playwright', 'cypress']),
  },
  xr: {
    dirs: new Set(['vr', 'xr', 'ar', 'openxr', 'headset', 'haptics', 'handtracking']),
    stems: new Set(['vr', 'xr', 'openxr', 'haptic', 'haptics', 'headset', 'motioncontroller']),
  },
  'mobile-game': {
    dirs: new Set(['touch', 'thermal', 'mobile-controls']),
    stems: new Set(['touch', 'thermal', 'joystick']),
  },
  luau: {
    dirs: new Set([
      'replicatedstorage',
      'serverscriptservice',
      'starterplayer',
      'startergui',
      'serverstorage',
      'luau',
      'roblox',
    ]),
    exts: new Set(['.luau', '.lua']),
  },
  desktop: {
    dirs: new Set(['electron', 'src-tauri', 'tauri', 'installer', 'installers', 'desktop', 'win32']),
  },
  mobile: {
    dirs: new Set(['phone', 'mobile', 'ios', 'android', 'flutter']),
    exts: new Set(['.dart', '.swift', '.kt']),
  },
  frontend: {
    dirs: new Set(['frontend', 'web', 'site', 'pages', 'routes', 'components', 'views', 'styles', 'css']),
    exts: new Set(['.svelte', '.vue', '.css', '.scss', '.html']),
  },
  backend: {
    dirs: new Set([
      'backend',
      'server',
      'api',
      'migrations',
      'db',
      'database',
      'controllers',
      'handlers',
      'middleware',
      'graphql',
      'workers',
    ]),
  },
  platform: {
    dirs: new Set([
      'infra',
      'infrastructure',
      'terraform',
      'k8s',
      'kubernetes',
      'helm',
      'docker',
      'deploy',
      'deployment',
      'workflows',
      'observability',
      'monitoring',
    ]),
  },
  data: {
    dirs: new Set(['etl', 'pipeline', 'pipelines', 'analytics', 'warehouse', 'dbt', 'airflow', 'spark', 'datasets']),
    exts: new Set(['.ipynb', '.sql']),
  },
  model: {
    dirs: new Set(['llm', 'llms', 'rag', 'embeddings', 'prompts', 'prompt', 'inference', 'evals', 'eval', 'training']),
    stems: new Set(['llm', 'rag', 'embedding', 'embeddings', 'prompt', 'inference', 'eval', 'tokenizer']),
  },
  tooling: {
    dirs: new Set(['cli', 'bin', 'sdk', 'tooling', 'codemods', 'generators']),
  },
};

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
  /** Project-relative file paths this chat recently edited or owned in tasks (bounded). */
  files?: string[];
}

type Suggestion = NonNullable<StudioChat['suggestion']>;

interface FolderRoleHit {
  /** Distinct matched files for this role. */
  files: number;
  /** Capped touch count across matched files. */
  touches: number;
  /** Touches grouped by display folder (e.g. "Source/Game/AI") -> distinct file count. */
  folders: Map<string, Set<string>>;
}

function splitTokens(text: string): string[] {
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function normalizeRelPath(raw: string): string | null {
  const cleaned = raw
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '')
    .replace(/\/+/g, '/');
  if (!cleaned || cleaned.length > 260) return null;
  if (cleaned.startsWith('/') || /^[a-zA-Z]:/.test(cleaned)) return null;
  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length === 0 || parts.some((p) => p === '..' || p === '.')) return null;
  return parts.join('/');
}

function isTestFileName(baseLower: string): boolean {
  return /\.(test|spec)\.[^.]+$/i.test(baseLower) || /_(test|spec)\.[^.]+$/i.test(baseLower);
}

/** Matches a single project-relative file path against allowed roles, preferring folder segments over filename stems. */
function matchFileRoles(rel: string, roles: readonly StudioRoleId[]): Map<StudioRoleId, number> {
  const parts = rel.split('/');
  const base = parts[parts.length - 1]!;
  const baseLower = base.toLowerCase();
  if (HOUSEKEEPING_FILES.has(baseLower)) return new Map();

  const dirParts = parts.slice(0, -1).map((d) => d.toLowerCase());
  const dirTokens = new Set<string>();
  for (const d of dirParts) {
    dirTokens.add(d);
    for (const tok of splitTokens(d)) dirTokens.add(tok);
  }
  const dot = baseLower.lastIndexOf('.');
  const ext = dot > 0 ? baseLower.slice(dot) : '';
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const stemTokens = new Set(splitTokens(stem));
  const looksLikeMl = [...dirTokens, ...stemTokens].some((t) => ML_TOKENS.has(t));
  const testFile = isTestFileName(baseLower);

  const hits = new Map<StudioRoleId, number>();
  for (const r of roles) {
    const rule = PATH_RULES[r];
    if (!rule) continue;
    let strength = 0;

    // Folder segment match is the primary signal.
    for (const d of dirParts) {
      if (r === 'gameplay' && d === 'ai' && looksLikeMl) continue;
      if (r === 'artist-3d' && d === 'models' && looksLikeMl) continue;
      if (rule.dirs.has(d)) {
        strength = Math.max(strength, 2);
        break;
      }
    }

    // Extension match (strong for domain-specific extensions like .umap, .hlsl, .wav, .luau, .glb).
    if (strength === 0 && ext && rule.exts?.has(ext)) {
      strength = 2;
    }

    // Test filename convention (*.test.*, *.spec.*) for qa / playtester.
    if (strength === 0 && testFile && (r === 'qa' || r === 'playtester')) {
      strength = 2;
    }

    // Filename stem fallback (weaker than a dedicated folder match).
    if (strength === 0 && rule.stems) {
      for (const tok of stemTokens) {
        if (r === 'gameplay' && tok === 'ai' && looksLikeMl) continue;
        if (rule.stems.has(tok)) {
          strength = 1;
          break;
        }
      }
    }

    if (strength > 0) hits.set(r, strength);
  }
  return hits;
}

function summarizeFolderEvidence(
  files: readonly string[] | undefined,
  roles: readonly StudioRoleId[],
): { byRole: Map<StudioRoleId, FolderRoleHit>; totalTouches: number } {
  const byRole = new Map<StudioRoleId, FolderRoleHit>();
  if (!files || files.length === 0) return { byRole, totalTouches: 0 };

  // Bound input length and cap repeated edits to the same file so one noisy file cannot dominate.
  const counts = new Map<string, number>();
  for (const raw of files.slice(0, MAX_EVIDENCE_FILES)) {
    const rel = normalizeRelPath(raw);
    if (!rel) continue;
    const prev = counts.get(rel) ?? 0;
    if (prev < MAX_TOUCHES_PER_FILE) counts.set(rel, prev + 1);
  }

  let totalTouches = 0;
  for (const [rel, touches] of counts) {
    const matched = matchFileRoles(rel, roles);
    if (matched.size === 0) continue;
    // If a file matched strongly on a folder for some role(s), ignore weaker stem-only hits on the same file.
    const bestStrength = Math.max(...matched.values());
    const winners = [...matched.entries()].filter(([, s]) => s === bestStrength).map(([r]) => r);
    const folder = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : rel;
    totalTouches += touches;
    for (const r of winners) {
      let entry = byRole.get(r);
      if (!entry) {
        entry = { files: 0, touches: 0, folders: new Map() };
        byRole.set(r, entry);
      }
      entry.files += 1;
      entry.touches += touches;
      let set = entry.folders.get(folder);
      if (!set) {
        set = new Set();
        entry.folders.set(folder, set);
      }
      set.add(rel);
    }
  }
  return { byRole, totalTouches };
}

function formatFolderReason(hit: FolderRoleHit): string {
  const top = [...hit.folders.entries()].sort((a, b) => b[1].size - a[1].size || a[0].localeCompare(b[0]));
  const [first, second] = top;
  const totalLabel = `${hit.files} ${hit.files === 1 ? 'file' : 'files'}`;
  if (!first) return `Most edits matched this area (${totalLabel}).`;
  if (second && first[1].size < hit.files && second[1].size >= 2 && first[1].size + second[1].size >= hit.files) {
    return `Most edits were in ${first[0]} and ${second[0]} (${totalLabel}).`;
  }
  return `Most edits were in ${first[0]} (${totalLabel}).`;
}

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

  const folderEv = summarizeFolderEvidence(e.files, roles);
  const score = new Map<
    StudioRoleId,
    {
      n: number;
      title: boolean;
      tasks: number;
      asked: number;
      folder: FolderRoleHit | null;
      folderScore: number;
      folderShare: number;
    }
  >();

  for (const r of roles) {
    const title = WORDS[r].test(e.title);
    const tasks = e.tasks.filter((t) => WORDS[r].test(t)).length;
    const asked = e.asked.filter((t) => WORDS[r].test(t)).length;
    const folder = folderEv.byRole.get(r) ?? null;
    const folderShare = folder && folderEv.totalTouches > 0 ? folder.touches / folderEv.totalTouches : 0;
    // Dominant folder work outweighs incidental chat mentions; a single incidental file stays small.
    const folderScore = !folder
      ? 0
      : folder.files >= 2 && folderShare >= 0.6
        ? Math.min(24, folder.files * 4 + folder.touches)
        : folder.files >= 2
          ? Math.min(12, folder.files * 2 + folder.touches)
          : Math.min(2, folder.touches);
    const n = (title ? 6 : 0) + tasks * 3 + asked + folderScore;
    if (n) score.set(r, { n, title, tasks, asked, folder, folderScore, folderShare });
  }

  const [first, second] = [...score].sort((a, b) => b[1].n - a[1].n);
  if (!first) return null;
  const [roleId, got] = first;
  const clear = !second || got.n >= second[1].n * 1.5;
  const strongFolder = Boolean(got.folder && got.folder.files >= 2 && got.folderShare >= 0.6);

  // Stay cautious: a single incidental file or a word or two in a long talk is not enough to guess.
  if (!got.title && !got.tasks && got.asked < 3 && (!got.folder || got.folder.files < 2)) return null;

  // If a chat touched many folders evenly, stay cautious (low confidence) unless an explicit title/task dominates.
  const splitFolders = Boolean(got.folder && folderEv.totalTouches >= 4 && got.folderShare < 0.6 && !got.title);
  const folderLed = Boolean(got.folder && got.folderScore >= (got.title ? 6 : 0) + got.tasks * 3 + got.asked);

  const reason = folderLed
    ? formatFolderReason(got.folder!)
    : got.title
      ? 'Its title says so.'
      : got.tasks
        ? `${got.tasks} of its tasks ${got.tasks === 1 ? 'was' : 'were'} about it.`
        : `${got.asked} of the last ${e.asked.length} things you asked it ${got.asked === 1 ? 'was' : 'were'} about it.`;

  const sure = !splitFolders && clear && (strongFolder || got.title || got.n >= 6) ? 'medium' : 'low';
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
