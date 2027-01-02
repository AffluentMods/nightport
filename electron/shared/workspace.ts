import type { StudioRoleId } from './game-studio';
export const WORKSPACE_IDS = [
  'desktop',
  'mobile',
  'web',
  'saas',
  'backend',
  'game',
  'mobile-game',
  'vr',
  'roblox',
  'ai',
  'tools',
  'data',
  'custom',
] as const;
export type WorkspaceId = (typeof WORKSPACE_IDS)[number];
export interface Workspace {
  id: WorkspaceId;
  title: string;
  about: string;
  roles: readonly StudioRoleId[];
  checks: readonly string[];
  tools: readonly string[];
}
const profile = (
  id: WorkspaceId,
  title: string,
  about: string,
  roles: StudioRoleId[],
  checks: string[],
  tools: string[],
): Workspace => ({ id, title, about, roles, checks, tools });
const game: StudioRoleId[] = [
  'gameplay',
  'world',
  'artist-3d',
  'animator',
  'ui-ux',
  'vfx',
  'audio',
  'systems',
  'performance',
  'playtester',
];
export const WORKSPACES: readonly Workspace[] = [
  profile(
    'desktop',
    'Desktop software',
    'Native windows, installers and local data.',
    ['desktop', 'developer', 'qa'],
    ['Window restore', 'Upgrade with existing data'],
    ['Platform SDK', 'UI automation'],
  ),
  profile(
    'mobile',
    'Mobile apps',
    'Phones, tablets and native integrations.',
    ['mobile', 'qa'],
    ['Background and resume', 'Offline recovery', 'Large text'],
    ['Device simulator', 'Maestro'],
  ),
  profile(
    'web',
    'Websites',
    'Responsive sites and browser applications.',
    ['frontend', 'qa'],
    ['Keyboard navigation', 'Mobile viewport', 'Page load'],
    ['Playwright', 'Accessibility audit'],
  ),
  profile(
    'saas',
    'Online service',
    'A website people sign in to and pay for.',
    ['frontend', 'backend', 'platform', 'qa'],
    ['Tenant separation', 'Subscription lifecycle'],
    ['Test database', 'Billing sandbox'],
  ),
  profile(
    'backend',
    'Backend',
    'Services, storage and background jobs.',
    ['backend', 'data', 'platform', 'qa'],
    ['API contract', 'Migration rehearsal', 'Retry safety'],
    ['Local database', 'API test runner'],
  ),
  profile(
    'game',
    'Games',
    'Playable builds, worlds and game systems.',
    game,
    ['Playtest', 'Frame pacing'],
    ['Engine editor', 'Profiler'],
  ),
  profile(
    'mobile-game',
    'Mobile games',
    'Touch controls and sustained device performance.',
    ['mobile-game', ...game, 'mobile'],
    ['Touch reach', 'Thermal soak', 'Resume mid-round'],
    ['Physical device', 'Engine profiler'],
  ),
  profile(
    'vr',
    'VR and AR',
    'Spatial interaction and headset comfort.',
    ['xr', ...game],
    ['Controller mapping', 'Headset playtest'],
    ['XR runtime', 'Device profiler'],
  ),
  profile(
    'roblox',
    'Roblox',
    'Studio, Luau and multiplayer experiences.',
    ['luau', ...game],
    ['Rojo sync', 'Two-player reset'],
    ['Roblox Studio', 'Rojo'],
  ),
  profile(
    'ai',
    'AI applications',
    'Model behavior, retrieval and cost.',
    ['model', 'backend', 'data', 'qa'],
    ['Evaluation set', 'Latency and spend'],
    ['Local evaluation harness'],
  ),
  profile(
    'tools',
    'Developer tools',
    'CLIs, SDKs, extensions and automation.',
    ['tooling', 'developer', 'qa'],
    ['Exit codes', 'Consumer compatibility'],
    ['Shell', 'Fixture project'],
  ),
  profile(
    'data',
    'Data engineering',
    'Pipelines, quality and reproducibility.',
    ['data', 'backend', 'qa'],
    ['Schema drift', 'Replay and reconciliation'],
    ['Fixture dataset', 'Query profiler'],
  ),
  profile(
    'custom',
    'Custom',
    'Choose any combination of specialists.',
    ['developer', 'qa'],
    ['Project acceptance criteria'],
    ['Project test runner'],
  ),
];
export function workspaceRoles(ids: readonly WorkspaceId[]): StudioRoleId[] {
  const chosen = ids.includes('custom') ? WORKSPACES : WORKSPACES.filter((w) => ids.includes(w.id));
  return [...new Set<StudioRoleId>(['studio-lead', ...chosen.flatMap((w) => w.roles), 'reviewer'])];
}
export const usesGame = (ids: readonly WorkspaceId[]) =>
  ids.some((id) => ['game', 'mobile-game', 'vr', 'roblox'].includes(id));
