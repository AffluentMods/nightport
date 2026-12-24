// Swappable workspace presets (Mobile App, Game / Steam, Web & Software).
// Product-neutral (no app-specific branding or Electron/Node imports) so shared cores can reuse it.
// Every recommended MCP server name MUST exist in electron/shared/mcp-catalog.ts (enforced by unit tests).

export const PROJECT_PROFILE_IDS = ['mobile', 'game', 'web'] as const;
export type ProjectProfileId = (typeof PROJECT_PROFILE_IDS)[number];

export const PROJECT_PROFILES_SETTING_KEY = 'projectProfiles';

export interface ProjectProfileDef {
  id: ProjectProfileId;
  title: string;
  tagline: string;
  summary: string;
  /** Verified MCP catalog server names recommended for this workspace type. */
  recommendedServers: readonly string[];
  /** Optional role keyword -> prioritized subset of verified servers for per-role Catalog Mode. */
  roleServers: readonly { keywords: readonly string[]; servers: readonly string[] }[];
  /** Recommended Vault playbook tags for this workspace type. */
  vaultTags: readonly string[];
  /** Short description of the visual QA review lane. */
  qaLane: string;
}

export const PROJECT_PROFILES: readonly ProjectProfileDef[] = [
  {
    id: 'mobile',
    title: 'Mobile app',
    tagline: 'iOS and Android apps, Flutter, React Native, native Swift or Kotlin.',
    summary: 'Prioritizes mobile UI automation, crash triage, and SDK lookup while loading other servers on demand.',
    recommendedServers: ['maestro', 'sentry', 'context7'],
    roleServers: [
      {
        keywords: [
          'qa',
          'test',
          'tester',
          'testing',
          'playtest',
          'playtester',
          'mobile',
          'ui',
          'emulator',
          'simulator',
        ],
        servers: ['maestro'],
      },
      { keywords: ['debug', 'crash', 'triage', 'ops'], servers: ['sentry'] },
      { keywords: ['docs', 'research', 'architect'], servers: ['context7'] },
    ],
    vaultTags: ['mobile-ui', 'app-store-review', 'play-console', 'revenuecat'],
    qaLane: 'Android Emulator pane and Maestro flow Before/After screenshots (iOS Simulator on Mac).',
  },
  {
    id: 'game',
    title: 'Game / Steam',
    tagline: 'Unity, Godot, Unreal Engine 5.8, Blender, and BYOK 3D or audio tools.',
    summary:
      'Keeps verified engine bridges and 3D/audio servers ready behind approval cards, without deprecated relays.',
    recommendedServers: ['unity', 'godot', 'unreal', 'blender', 'tripo', 'meshy', 'elevenlabs_key'],
    roleServers: [
      { keywords: ['art', '3d', 'mesh', 'model', 'asset', 'texture'], servers: ['blender', 'tripo', 'meshy'] },
      { keywords: ['audio', 'sfx', 'sound', 'voice', 'music'], servers: ['elevenlabs_key'] },
      {
        keywords: ['engine', 'build', 'builder', 'playtest', 'playtester', 'scene', 'gameplay', 'level'],
        servers: ['unity', 'godot', 'unreal'],
      },
    ],
    vaultTags: ['game-loop', 'steam-store', 'cc0-assets', 'shader-perf'],
    qaLane: 'Viewport Before/After capture, console error summary, and editor resource lock.',
  },
  {
    id: 'web',
    title: 'Web and software',
    tagline: 'Web apps, APIs, desktop tools, and headless browser visual checks.',
    summary: 'Pairs Playwright browser QA with repo, cloud, and database servers while trimming unused schemas.',
    recommendedServers: ['playwright', 'github', 'cloudflare', 'vercel', 'supabase', 'context7'],
    roleServers: [
      { keywords: ['qa', 'test', 'tester', 'testing', 'browser', 'ui', 'visual', 'e2e'], servers: ['playwright'] },
      {
        keywords: ['deploy', 'cloud', 'infra', 'db', 'database', 'backend'],
        servers: ['cloudflare', 'vercel', 'supabase'],
      },
      { keywords: ['code', 'review', 'repo', 'docs'], servers: ['github', 'context7'] },
    ],
    vaultTags: ['web-security', 'accessibility', 'release-checklist'],
    qaLane: 'Playwright desktop and mobile viewport Before/After diff and console log check.',
  },
];

export function isProjectProfileId(value: unknown): value is ProjectProfileId {
  return typeof value === 'string' && (PROJECT_PROFILE_IDS as readonly string[]).includes(value);
}

export function projectProfileById(id: ProjectProfileId | null | undefined): ProjectProfileDef | null {
  if (!id) return null;
  return PROJECT_PROFILES.find((p) => p.id === id) ?? null;
}

/** Reads a persisted projectId -> profileId map safely, dropping unknown values. */
export function parseProjectProfileMap(raw: unknown): Record<string, ProjectProfileId> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, ProjectProfileId> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (/^\d{1,12}$/.test(k) && isProjectProfileId(v)) out[k] = v;
  }
  return out;
}

/**
 * Verified MCP server names prioritized for a project profile and optional chat/team role.
 * Returns an empty list when no profile is assigned.
 */
export function profilePreferredServers(
  profileId: ProjectProfileId | null | undefined,
  roleName?: string | null,
): string[] {
  const def = projectProfileById(profileId);
  if (!def) return [];
  // Whole words only: a role called "Builder" is not a "ui" role because those letters are in it.
  const roleWords = new Set(
    (roleName ?? '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean),
  );
  if (roleWords.size) {
    const matched = new Set<string>();
    for (const rule of def.roleServers) {
      if (rule.keywords.some((kw) => roleWords.has(kw))) {
        for (const s of rule.servers) matched.add(s);
      }
    }
    if (matched.size > 0) return [...matched];
  }
  return [...def.recommendedServers];
}
