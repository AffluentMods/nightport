import { describe, expect, it } from 'vitest';
import { MCP_PLUGIN_CATALOG, findCatalogPlugin } from '../../electron/shared/mcp-catalog';
import {
  PROJECT_PROFILES,
  parseProjectProfileMap,
  profilePreferredServers,
  projectProfileById,
} from '../../electron/shared/project-profiles';
import {
  CATALOG_FIND,
  CATALOG_USE,
  catalogSummary,
  catalogToolDefs,
  findTools,
  type HubTool,
} from '../../electron/mcp/hub';
import { findBeforeAfterPair } from '../../src/components/beforeAfter';

const tool = (server: string, name: string, description = 'Tool'): HubTool => ({
  name: `${server}__${name}`,
  server,
  tool: name,
  description,
  inputSchema: { type: 'object', properties: {} },
  readOnly: true,
});

describe('Project Profiles catalog integrity', () => {
  it('references only verified entries in MCP_PLUGIN_CATALOG and excludes deprecated/unconfirmed servers', () => {
    const catalogNames = new Set(MCP_PLUGIN_CATALOG.map((p) => p.name));
    expect(PROJECT_PROFILES.map((p) => p.id)).toEqual(['mobile', 'game', 'web']);
    for (const profile of PROJECT_PROFILES) {
      expect(profile.recommendedServers.length).toBeGreaterThan(0);
      for (const s of profile.recommendedServers) {
        expect(catalogNames.has(s), `unknown MCP server ${s} in profile ${profile.id}`).toBe(true);
        expect(findCatalogPlugin(s)).not.toBeNull();
      }
      for (const rule of profile.roleServers) {
        for (const s of rule.servers) {
          expect(catalogNames.has(s), `unknown role MCP server ${s} in profile ${profile.id}`).toBe(true);
        }
      }
      // Excluded per verification report: no deprecated Unity official relay, no unconfirmed Aseprite or godot-ai.
      expect(profile.recommendedServers).not.toContain('unity_official');
      expect(profile.recommendedServers).not.toContain('aseprite');
      expect(profile.recommendedServers).not.toContain('godot-ai');
      // No em or en dashes anywhere in profile copy.
      const text = [profile.title, profile.tagline, profile.summary, profile.qaLane].join(' ');
      expect(text).not.toMatch(/[\u2013\u2014]/);
    }
  });

  it('parses persisted project profile maps safely and resolves role-scoped server preferences', () => {
    expect(parseProjectProfileMap(null)).toEqual({});
    expect(parseProjectProfileMap({ '1': 'mobile', '2': 'game', bad: 'web', '3': 'unknown' })).toEqual({
      '1': 'mobile',
      '2': 'game',
    });
    expect(projectProfileById('web')?.title).toBe('Web and software');
    expect(profilePreferredServers(null)).toEqual([]);
    expect(profilePreferredServers('mobile')).toEqual(['maestro', 'sentry', 'context7']);
    expect(profilePreferredServers('mobile', 'Mobile QA Playtester')).toEqual(['maestro']);
    expect(profilePreferredServers('game', '3D Art Director')).toEqual(['blender', 'tripo', 'meshy']);
    expect(profilePreferredServers('game', 'Sound Designer (SFX)')).toEqual(['elevenlabs_key']);
    // Whole words: "Builder" holds the letters "ui" but is not a UI role, and "Scenery" is not "scene".
    const everyWeb = ['playwright', 'github', 'cloudflare', 'vercel', 'supabase', 'context7'];
    expect(profilePreferredServers('web', 'Builder')).toEqual(everyWeb);
    expect(profilePreferredServers('web', 'Guide writer')).toEqual(everyWeb);
    expect(profilePreferredServers('web', 'UI builder')).toEqual(['playwright']);
    expect(profilePreferredServers('web', 'qa/test lead')).toEqual(['playwright']);
    expect(profilePreferredServers('mobile', 'Requalification')).toEqual(['maestro', 'sentry', 'context7']);
    expect(profilePreferredServers('web', 'Unrelated Custom Role')).toEqual([
      'playwright',
      'github',
      'cloudflare',
      'vercel',
      'supabase',
      'context7',
    ]);
  });
});

describe('Per-profile Catalog Mode hook in McpHub', () => {
  const format = (t: HubTool) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema });

  it('hydrates active profile servers directly and defers non-profile servers to catalog search', () => {
    const tools: HubTool[] = [
      tool('maestro', 'run_flow', 'Run a mobile UI flow'),
      tool('maestro', 'take_screenshot', 'Capture device screen'),
      tool('cloudflare', 'deploy_worker', 'Deploy a Cloudflare worker'),
      tool('github', 'list_issues', 'List repository issues'),
    ];
    const defs = catalogToolDefs(tools, format, {
      profileLabel: 'Mobile app (QA)',
      preferredServers: ['maestro'],
    });
    const names = defs.map((d) => d.name);
    expect(names).toEqual(['maestro__run_flow', 'maestro__take_screenshot', CATALOG_FIND, CATALOG_USE]);
    expect(defs.find((d) => d.name === CATALOG_FIND)?.description).toContain('Active profile: Mobile app (QA)');
    expect(defs.find((d) => d.name === CATALOG_FIND)?.description).toContain('cloudflare');
    expect(defs.find((d) => d.name === CATALOG_FIND)?.description).not.toContain('maestro (');
  });

  it('with a profile on and none of its servers connected, every other server stays behind the catalog', () => {
    for (const n of [1, 3, 40]) {
      const tools = Array.from({ length: n }, (_, i) => tool('cloudflare', `op_${i}`, `Operation ${i}`));
      const defs = catalogToolDefs(tools, format, { profileLabel: 'Mobile app', preferredServers: ['maestro'] });
      expect(defs.map((d) => d.name)).toEqual([CATALOG_FIND, CATALOG_USE]);
    }
    expect(catalogToolDefs([], format, { preferredServers: ['maestro'] })).toEqual([]);
  });

  it('never gives a model more than the budget, the two catalog tools counted', () => {
    const own = (n: number) => Array.from({ length: n }, (_, i) => tool('maestro', `flow_${i}`, `Flow ${i}`));
    const other = [tool('github', 'list_issues', 'List repository issues')];
    const ctx = { preferredServers: ['maestro'] };
    // 38 of its own and the two catalog tools: exactly the budget.
    expect(catalogToolDefs([...own(38), ...other], format, ctx)).toHaveLength(40);
    // 39 or 40 of its own would make 41 or 42 with the catalog tools: everything goes behind the catalog.
    expect(catalogToolDefs([...own(39), ...other], format, ctx).map((d) => d.name)).toEqual([
      CATALOG_FIND,
      CATALOG_USE,
    ]);
    expect(catalogToolDefs([...own(40), ...other], format, ctx).map((d) => d.name)).toEqual([
      CATALOG_FIND,
      CATALOG_USE,
    ]);
    // Only its own servers on: all of them up to the budget, and the catalog past it.
    expect(catalogToolDefs(own(40), format, ctx)).toHaveLength(40);
    expect(catalogToolDefs(own(41), format, ctx).map((d) => d.name)).toEqual([CATALOG_FIND, CATALOG_USE]);
    for (const n of [0, 1, 20, 38, 39, 40, 41, 80])
      for (const m of [0, 1, 5, 60]) {
        const all = [...own(n), ...Array.from({ length: m }, (_, i) => tool('github', `g_${i}`, `G ${i}`))];
        expect(catalogToolDefs(all, format, ctx).length).toBeLessThanOrEqual(40);
        expect(catalogToolDefs(all, format).length).toBeLessThanOrEqual(40);
      }
  });

  it('keeps standard behavior when no profile is active and prioritizes preferred servers in summary and search', () => {
    const tools: HubTool[] = [
      tool('cloudflare', 'screenshot_page', 'Capture page screenshot'),
      tool('maestro', 'screenshot_device', 'Capture device screenshot'),
    ];
    expect(catalogToolDefs(tools, format).map((d) => d.name)).toEqual([
      'cloudflare__screenshot_page',
      'maestro__screenshot_device',
    ]);
    const summary = catalogSummary(tools, ['maestro']);
    expect(summary.indexOf('maestro')).toBeLessThan(summary.indexOf('cloudflare'));
    const hits = findTools(tools, 'screenshot', undefined, ['maestro']);
    expect(hits[0]?.server).toBe('maestro');
  });
});

describe('Before/After deliverable image pairing', () => {
  it('returns null with fewer than two images and pairs before/after screenshots cleanly', () => {
    expect(findBeforeAfterPair({ files: ['C:/demo/readme.md', 'C:/demo/only.png'], checks: null })).toBeNull();
    expect(
      findBeforeAfterPair({
        files: ['C:/demo/after-checkout.png', 'C:/demo/notes.md', 'C:/demo/before-checkout.png'],
        checks: null,
      }),
    ).toEqual({
      beforePath: 'C:/demo/before-checkout.png',
      afterPath: 'C:/demo/after-checkout.png',
      beforeLabel: 'Before (before-checkout.png)',
      afterLabel: 'After (after-checkout.png)',
      ordered: true,
    });
    // Two pictures that do not say which came first are not called Before and After.
    expect(findBeforeAfterPair({ files: ['C:/demo/phone.png', 'C:/demo/desktop.png'], checks: null })).toEqual({
      beforePath: 'C:/demo/phone.png',
      afterPath: 'C:/demo/desktop.png',
      beforeLabel: 'phone.png',
      afterLabel: 'desktop.png',
      ordered: false,
    });
    expect(
      findBeforeAfterPair({
        files: ['C:/demo/before.png'],
        checks: {
          checks: [],
          consoleErrors: 0,
          consoleWarnings: 0,
          firstError: null,
          players: null,
          screenshot: 'C:/demo/playtest.png',
          tools: {},
          at: '2026-12-10',
        },
      }),
    ).toEqual({
      beforePath: 'C:/demo/before.png',
      afterPath: 'C:/demo/playtest.png',
      beforeLabel: 'Before (before.png)',
      afterLabel: 'After (playtest.png)',
      ordered: true,
    });
  });
});
