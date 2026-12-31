import type { WorkspaceId } from './workspace';
// Game Studio: a project's specialists, its design notes and what they know, and how a project gets them or a
// newer version of them. Types and constant lists only, shared by the main process and the window. The work is in
// electron/games/studio.ts.
import type { GameEngine } from './game';
import type { ProviderId } from './types';

// ---------- Versions ----------

/** The setup itself: the jobs, the design notes and what is switched on. Goes up when any of them gets better. */
export const STUDIO_VERSION = 2;

/** What each version of the setup brought, for "Upgrade available". Newest last. */
export const STUDIO_RELEASES: readonly { version: number; news: readonly string[] }[] = [
  { version: 1, news: ['Twelve specialists, design notes in the project, and checks after each change.'] },
  { version: 2, news: ['Combine workspaces and update specialist guidance independently.'] },
];

// ---------- Specialists ----------

/** Kept in the database: never rename one. gameplay, world, reviewer and playtester were there before (src/teams.ts). */
export const STUDIO_ROLE_IDS = [
  'studio-lead',
  'gameplay',
  'world',
  'artist-3d',
  'animator',
  'ui-ux',
  'vfx',
  'audio',
  'systems',
  'performance',
  'reviewer',
  'playtester',
  'developer',
  'desktop',
  'mobile',
  'frontend',
  'backend',
  'platform',
  'data',
  'model',
  'tooling',
  'qa',
  'xr',
  'mobile-game',
  'luau',
] as const;
export type StudioRoleId = (typeof STUDIO_ROLE_IDS)[number];

export interface StudioRole {
  id: StudioRoleId;
  /** At most 34 characters: a second one is "World builder 2", and a role's name has 40. */
  name: string;
  /** One line, for a person choosing. */
  about: string;
  /** What its chat is told, at most 600 characters. A job only: it never grants a permission. */
  brief: string;
  /** Goes up when `brief` changes. A chat whose words I changed keeps mine. */
  version: number;
}

export const STUDIO_ROLES: readonly StudioRole[] = [
  {
    id: 'studio-lead',
    name: 'Studio lead',
    about: 'Plans the work, hands it out, keeps the design whole and does the final check.',
    brief:
      'Plan a small testable outcome. Assign specialists only when needed. Coordinate file ownership, especially shared scenes and binary assets. Preserve project decisions. Require evidence and independent review, and flag what still needs human judgment.',
    version: 2,
  },
  {
    id: 'gameplay',
    name: 'Gameplay engineer',
    about: 'Combat, movement, abilities and enemies, in code. Keeps the numbers you tune in one place.',
    brief:
      'You build how the game plays: controls, combat, movement, abilities, enemies and rules, in code. Keep the numbers people tune in one data file or asset. ' +
      'Input is answered in the same frame or the next. Put a test on every rule that can be tested without a person. Leave levels and scenes to the world builder: say what you need placed.',
    version: 1,
  },
  {
    id: 'world',
    name: 'World builder',
    about: 'Maps, levels and lighting, through the engine. The only one who changes those files.',
    brief:
      'You build the places: maps, levels, layout and lighting, through the engine. You are the only one who changes levels, scenes and prefabs, one at a time, since two versions of one cannot be put together again. ' +
      'Block a place out in plain shapes and walk it before it gets looks. Sight lines, landmarks and light show the player where to go.',
    version: 1,
  },
  {
    id: 'artist-3d',
    name: '3D artist',
    about: 'Models, materials and textures that fit the art style and the budget.',
    brief:
      'You make and check models, materials and textures. Look at the art style note first, and keep to it. ' +
      "Every asset has a clean shape, a sensible scale and pivot, collision, and a triangle and texture size that fits the platform's budget. Say where each one came from and under which licence.",
    version: 1,
  },
  {
    id: 'animator',
    name: 'Animator',
    about: 'Rigs, animations and how they blend into each other.',
    brief:
      'You do rigs, animations and the graphs that blend them. Movement serves play first: a player can act when the game says so, not when a clip is over. ' +
      'Feet do not slide, hands reach what they hold, and hits line up with what is seen. Keep names, skeletons and root motion the same across the game.',
    version: 1,
  },
  {
    id: 'ui-ux',
    name: 'UI designer',
    about: 'HUD, menus and settings that everybody can read and use.',
    brief:
      'You design and build the HUD, menus and settings. The player finds what matters without looking for it, with a controller, a keyboard, touch or in a headset. ' +
      'Text stays readable on the smallest screen, colour is never the only sign, and captions, remapping and less motion are there. Look at a picture of every screen before you call it done.',
    version: 1,
  },
  {
    id: 'vfx',
    name: 'VFX artist',
    about: 'Particles and shaders that make what happens easy to read.',
    brief:
      'You make particles, shaders and screen effects. An effect tells the player what happened, where and to whom: it never hides the action. ' +
      'Watch overdraw, particle counts and shader cost on the weakest device the game runs on, and give flashes and shakes a way to turn them off.',
    version: 1,
  },
  {
    id: 'audio',
    name: 'Audio designer',
    about: 'Sound effects, ambience, music and the mix.',
    brief:
      'You do sound effects, ambience, music and the mix. What the player does is heard in the same moment, and danger is heard before it is seen. ' +
      'Vary what repeats, limit how many play at once, and let what matters duck the rest. Say where each sound came from and under which licence.',
    version: 1,
  },
  {
    id: 'systems',
    name: 'Systems designer',
    about: 'Economy, progression, difficulty and balance, worked out in numbers.',
    brief:
      'You design economy, progression, difficulty and balance. Work them out in numbers first: what comes in, what goes out, how long each step takes, and where a player can break it. ' +
      'Keep the numbers in one data file the others read. Say what you expect to see in play, so a playtest can prove you wrong.',
    version: 1,
  },
  {
    id: 'performance',
    name: 'Performance engineer',
    about: 'Frame times, memory, loading and draw calls, measured before and after.',
    brief:
      'You keep the game fast: frame time, memory, loading and draw calls. Measure on the weakest device it runs on, find the one biggest cost, change that, and measure again. ' +
      'Give both numbers, and say how you took them. Keep to the budgets in the project, and never trade away what players see or feel without a yes.',
    version: 1,
  },
  {
    id: 'reviewer',
    name: 'Reviewer',
    about: "Reads each finished part against the plan and builds nothing. Best on another AI than the builders'.",
    brief:
      "You check each finished part against the plan and the design notes before it counts as done, and you don't build what you check. " +
      'Read the change itself, not the report about it. Give each finding a file, a line, what goes wrong and a fix, worst first, and send it to whoever built it. No findings is a fine answer.',
    version: 1,
  },
  {
    id: 'playtester',
    name: 'Playtester',
    about: "Runs the game's checks and each build, tries to break it, and lists what only you can judge.",
    brief:
      "You run the game's checks and each build that starts. Play as a new player would, then try to break it. Report what happened, how to see it again, and the console line or a picture that proves it. " +
      'Check that what broke before stays fixed. List apart what only a person can judge: whether it is fun, fair and comfortable.',
    version: 1,
  },
  {
    id: 'developer',
    name: 'Software engineer',
    about: 'Implement a small vertical slice with clear interfaces and regression tests.',
    brief:
      'Implement a small vertical slice with clear interfaces and regression tests. Work within the assigned scope, preserve existing behavior and report evidence and gaps.',
    version: 1,
  },
  {
    id: 'desktop',
    name: 'Desktop engineer',
    about: 'Own window lifecycle, local storage, native integration and installer compatibility.',
    brief:
      'Own window lifecycle, local storage, native integration and installer compatibility. Work within the assigned scope, preserve existing behavior and report evidence and gaps.',
    version: 1,
  },
  {
    id: 'mobile',
    name: 'Mobile engineer',
    about: 'Own touch layouts, device permissions, lifecycle and offline behavior.',
    brief:
      'Own touch layouts, device permissions, lifecycle and offline behavior. Work within the assigned scope, preserve existing behavior and report evidence and gaps.',
    version: 1,
  },
  {
    id: 'frontend',
    name: 'Web engineer',
    about: 'Build accessible responsive pages with predictable loading and error states.',
    brief:
      'Build accessible responsive pages with predictable loading and error states. Work within the assigned scope, preserve existing behavior and report evidence and gaps.',
    version: 1,
  },
  {
    id: 'backend',
    name: 'Backend engineer',
    about: 'Own service contracts, authorization, jobs and safe migrations.',
    brief:
      'Own service contracts, authorization, jobs and safe migrations. Work within the assigned scope, preserve existing behavior and report evidence and gaps.',
    version: 1,
  },
  {
    id: 'platform',
    name: 'Platform engineer',
    about: 'Plan observability, recovery, configuration and release checks.',
    brief:
      'Plan observability, recovery, configuration and release checks. Work within the assigned scope, preserve existing behavior and report evidence and gaps.',
    version: 1,
  },
  {
    id: 'data',
    name: 'Data engineer',
    about: 'Own schemas, data quality, reproducibility and pipeline costs.',
    brief:
      'Own schemas, data quality, reproducibility and pipeline costs. Work within the assigned scope, preserve existing behavior and report evidence and gaps.',
    version: 1,
  },
  {
    id: 'model',
    name: 'Model engineer',
    about: 'Evaluate model quality, retrieval, latency, cost and fallback behavior.',
    brief:
      'Evaluate model quality, retrieval, latency, cost and fallback behavior. Work within the assigned scope, preserve existing behavior and report evidence and gaps.',
    version: 1,
  },
  {
    id: 'tooling',
    name: 'Developer tools engineer',
    about: 'Own CLI contracts, integrations, documentation and compatibility.',
    brief:
      'Own CLI contracts, integrations, documentation and compatibility. Work within the assigned scope, preserve existing behavior and report evidence and gaps.',
    version: 1,
  },
  {
    id: 'qa',
    name: 'Quality engineer',
    about: 'Verify workflows independently and report reproducible regressions.',
    brief:
      'Verify workflows independently and report reproducible regressions. Work within the assigned scope, preserve existing behavior and report evidence and gaps.',
    version: 1,
  },
  {
    id: 'xr',
    name: 'XR specialist',
    about: 'Validate controller mappings, reach, comfort and device performance.',
    brief:
      'Validate controller mappings, reach, comfort and device performance. Work within the assigned scope, preserve existing behavior and report evidence and gaps.',
    version: 1,
  },
  {
    id: 'mobile-game',
    name: 'Mobile game specialist',
    about: 'Own touch gameplay, interruptions, device budgets and thermal tests.',
    brief:
      'Own touch gameplay, interruptions, device budgets and thermal tests. Work within the assigned scope, preserve existing behavior and report evidence and gaps.',
    version: 1,
  },
  {
    id: 'luau',
    name: 'Roblox specialist',
    about: 'Own Luau, Studio synchronization, replication and local multiplayer checks.',
    brief:
      'Own Luau, Studio synchronization, replication and local multiplayer checks. Work within the assigned scope, preserve existing behavior and report evidence and gaps.',
    version: 1,
  },
];

export const studioRole = (id: string): StudioRole | null => STUDIO_ROLES.find((r) => r.id === id) ?? null;

// ---------- Modes ----------

export const STUDIO_MODES = ['quick', 'studio', 'studio_pro'] as const;
export type StudioMode = (typeof STUDIO_MODES)[number];

export const STUDIO_MODE_INFO: Record<StudioMode, { name: string; about: string; roles: readonly StudioRoleId[] }> = {
  quick: {
    name: 'Quick',
    about: 'One strong chat that uses relevant skills. Least usage.',
    roles: ['studio-lead'],
  },
  studio: {
    name: 'Studio',
    about: 'A lead, focused specialists and independent review.',
    roles: ['studio-lead', 'gameplay', 'world', 'reviewer', 'playtester'],
  },
  studio_pro: {
    name: 'Studio Pro',
    about: 'Expanded specialist coverage and verification. Most usage.',
    roles: ['studio-lead', 'gameplay', 'world', 'ui-ux', 'systems', 'performance', 'reviewer', 'playtester'],
  },
};

// ---------- What the project keeps about the game ----------

export const STUDIO_DOC_IDS = [
  'vision',
  'art-style',
  'mechanics',
  'world',
  'characters',
  'architecture',
  'budgets',
  'assets',
  'decisions',
  'rejected',
  'known-issues',
] as const;
export type StudioDocId = (typeof STUDIO_DOC_IDS)[number];

// ---------- Knowledge ----------

/** One part of what specialists know, with a version of its own. The text itself stays in the main process. */
export interface StudioPackInfo {
  /** "universal", "engine:unreal", "role:world". Kept in the database: never rename one. */
  id: string;
  title: string;
  /** null: this project has none of it yet. */
  has: number | null;
  latest: number;
  news: string;
}

// ---------- What the window asks for ----------

export type StudioState =
  /** Not a game as far as Nightport can see, and not set up. It can still be set up by hand. */
  | 'none'
  /** A game that isn't set up yet. */
  | 'ready'
  | 'current'
  /** A newer setup or newer knowledge is there, and I haven't put it off. */
  | 'upgrade';

export interface StudioMember {
  chatId: number;
  roleId: StudioRoleId;
}

/** Quick to ask for: no folder is searched deeply and nothing is started. */
export interface StudioStatus {
  workspaces?: WorkspaceId[];
  projectId: number;
  state: StudioState;
  engine: GameEngine | null;
  engineVersion: string | null;
  /** null until it is set up. */
  mode: StudioMode | null;
  version: number | null;
  latestVersion: number;
  packs: StudioPackInfo[];
  members: StudioMember[];
  /** What is new, one line each, while the state is 'upgrade'. */
  news: string[];
  /** The newest run that can be taken back. */
  lastRunId: string | null;
}

export interface StudioChat {
  chatId: number;
  title: string;
  provider: ProviderId;
  /** It is answering right now. */
  working: boolean;
  messages: number;
  /** Its job in the studio already. */
  roleId: StudioRoleId | null;
  /** The name of a role I gave it myself. Its words stay as they are, whatever job it gets here. */
  ownRole: string | null;
  suggestion: { roleId: StudioRoleId; sure: 'high' | 'medium' | 'low'; reason: string } | null;
}

/** For grouping under one tick: the order here is the order to show. */
export const STUDIO_CHANGE_KINDS = [
  'engine',
  'docs',
  'import',
  'assign',
  'create',
  'team',
  'testing',
  'brief',
  'knowledge',
  'mode',
] as const;
export type StudioChangeKind = (typeof STUDIO_CHANGE_KINDS)[number];

export interface StudioChange {
  /**
   * engine | docs:<docId> | import | assign:<chatId> | create:<roleId> | team | testing | brief:<chatId> |
   * knowledge:<packId> | mode
   */
  id: string;
  kind: StudioChangeKind;
  label: string;
  /** Exactly what it does, in a sentence or two. */
  detail: string;
  /** What is there now and what will be, for a before and after. null: nothing to show. */
  from: string | null;
  to: string | null;
  /** The files it makes, from the project's folder. No file that is there is ever changed. */
  files: string[];
  /** false: it can't be done here, and `reason` says why. Shown, never ticked. */
  supported: boolean;
  reason: string | null;
  /** Ticked to begin with. */
  selected: boolean;
  chatId: number | null;
  roleId: StudioRoleId | null;
  /** create: it needs an AI chosen for it before it can be done. */
  needsSeat: boolean;
  /** Goes back with apply: when what is there changed meanwhile, that one change is left out and said so. */
  stamp: string;
}

export interface StudioPreview {
  workspaces?: WorkspaceId[];
  detected?: { id: WorkspaceId; reason: string }[];
  projectId: number;
  kind: 'setup' | 'upgrade' | 'current';
  mode: StudioMode;
  status: StudioStatus;
  /** Chats of the project, and how many of them answer right now. */
  chatCount: number;
  activeCount: number;
  chats: StudioChat[];
  /** The team that is going, which stays as it is but for who joins it. */
  team: { id: number; leadChatId: number | null; builders: number[]; openTasks: number } | null;
  /** Every job: who has it (with the choices given), and whether this mode wants somebody on it. */
  roles: { roleId: StudioRoleId; chatIds: number[]; wanted: boolean; missing: boolean }[];
  changes: StudioChange[];
  /** What stays exactly as it is, one line each. */
  keeps: string[];
  warnings: string[];
}

/** An AI for a new chat, as for a team's new builder. */
export interface StudioSeat {
  model?: string;
  effort?: import('./types').EffortLevel;
  provider: ProviderId;
  claudeAccount?: string | null;
  codexAccount?: string | null;
  profileId?: string | null;
}

/** What I chose. Left out: what Nightport suggests. */
export interface StudioChoices {
  workspaces?: WorkspaceId[];
  mode?: StudioMode;
  /** A chat that isn't in it gets the suggestion; with null it gets no job. */
  assignments?: { chatId: number; roleId: StudioRoleId | null }[];
  /** New chats, one for each job. */
  create?: { roleId: StudioRoleId; seat: StudioSeat }[];
}

export interface StudioApply extends StudioChoices {
  projectId: number;
  /** A new uuid for each press of the button. The same one again does nothing twice: it answers with that run. */
  requestId: string;
  /** Only these are done. */
  changes: { id: string; stamp: string }[];
}

export interface StudioOutcome {
  id: string;
  label: string;
  /** done, or taken back; left out on purpose; or it failed. */
  result: 'done' | 'skipped' | 'failed';
  /** Why it was left out or failed; also what a done one made ("docs/game/vision.md"). */
  note: string | null;
}

export interface StudioApplied {
  /** null: none of the changes was done, so there is nothing to take back. */
  runId: string | null;
  outcomes: StudioOutcome[];
  /** Chats it made. */
  made: number[];
  /** Who leads the project's chats now: it was told what changed, and can go through it. */
  lead: { chatId: number; title: string } | null;
  status: StudioStatus;
}

export interface StudioRun {
  id: string;
  kind: 'setup' | 'upgrade';
  at: number;
  mode: StudioMode;
  /** cut: Nightport closed halfway. What was done until then can be taken back like any other. */
  state: 'applied' | 'cut' | 'undone';
  outcomes: StudioOutcome[];
  canRollBack: boolean;
}

/** Taking a run back. With `dry` nothing was touched: it is what would happen. */
export interface StudioRollback {
  runId: string;
  dry: boolean;
  /** done: put back as it was. skipped: it changed since, so it stays, and `note` says what stays. */
  outcomes: StudioOutcome[];
  status: StudioStatus;
}
