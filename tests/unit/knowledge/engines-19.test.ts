// Verifies electron/knowledge/packs/engines-19.json: format, no overlap, search ranking (with and without
// neighbouring collisions), and execution of every worked example extracted directly from the pack (including
// real headless Blender 4.0.1 for the EEVEE probe and shadow guide).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { bundledKnowledge } from '../../../electron/knowledge/catalog';
import { searchKnowledge } from '../../../electron/knowledge/retrieve';
import { checkEntry } from '../../../electron/knowledge/schema';
import type { WorkspaceId } from '../../../electron/shared/workspace';

const ROOT = path.join(import.meta.dirname, '../../..');
const PACKS = path.join(ROOT, 'electron/knowledge/packs');
const LAB = path.join(ROOT, 'tests/qa/kn19-engines');

// Overlay the sidecar everyday words so search tests match post-merge behaviour without editing shared asked.ts.
vi.mock('../../../electron/knowledge/asked', async (original) => {
  const { ASKED } = await original<{ ASKED: Record<string, string> }>();
  const file = path.join(import.meta.dirname, '../../qa/kn19-engines/asked.json');
  const words = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>) : {};
  return { ASKED: { ...ASKED, ...words } };
});

interface Entry {
  id: string;
  title: string;
  summary: string;
  when: string;
  keywords: string[];
  body: string;
  sources: string[];
  reviewed: string;
  evidence: string;
}

const readPack = (file: string) => JSON.parse(readFileSync(path.join(PACKS, file), 'utf8')) as Entry[];
const entries = readPack('engines-19.json');

const EXPECTED_IDS = [
  'game/engine-godot/gi-debug-views-and-hdr',
  'game/engine-unity/apv-light-leaks',
  'game/engine-unity/hdrp-urp-material-checks',
  'game/engine-unreal/lumen-vsm-and-tsr-buffers',
  'game/lighting/blender-eevee-probes-and-shadows',
  'game/performance/reading-a-renderdoc-capture',
  'game/playtesting/automated-play-and-screenshot-tests',
  'game/save-systems/engine-save-formats-and-upgrades',
  'roblox/lighting/surfaceappearance-and-microprofiler',
];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Code = any;
const codeBlock = (id: string, lang: 'js' | 'python'): string => {
  const entry = entries.find((e) => e.id === id);
  if (!entry) throw new Error(`missing guide ${id}`);
  return [...entry.body.matchAll(new RegExp(`^\`\`\`${lang}\\n([\\s\\S]*?)^\`\`\`$`, 'gm'))]
    .map((m) => m[1]!)
    .join('\n');
};
async function loadJs(id: string): Promise<Record<string, Code>> {
  const src = codeBlock(id, 'js');
  if (!src.trim()) throw new Error(`no js block in ${id}`);
  const b64 = Buffer.from(src).toString('base64');
  return (await import(/* @vite-ignore */ `data:text/javascript;base64,${b64}`)) as Record<string, Code>;
}

const temp = mkdtempSync(path.join(tmpdir(), 'kn19-engines-'));
afterAll(() => rmSync(temp, { recursive: true, force: true, maxRetries: 5 }));

function findBlender(): string | null {
  const candidates = [
    process.env.BLENDER_BIN,
    'C:\\Program Files\\Blender Foundation\\Blender 4.0\\blender.exe',
    'blender',
  ].filter((x): x is string => Boolean(x));
  for (const bin of candidates) {
    const r = spawnSync(bin, ['--version'], { encoding: 'utf8', timeout: 10_000 });
    if (r.status === 0 && /Blender \d+/i.test(r.stdout ?? '')) return bin;
  }
  return null;
}

describe('engines-19 pack structure and hygiene', () => {
  it('loads cleanly through bundledKnowledge and satisfies schema and style rules for all 9 guides', () => {
    const catalog = bundledKnowledge();
    expect(catalog.problems.filter((p) => p.where.startsWith('engines-19.json'))).toEqual([]);
    expect(entries.map((e) => e.id).sort()).toEqual(EXPECTED_IDS);

    const bad: string[] = [];
    for (const e of entries) {
      const say = (msg: string) => bad.push(`${e.id}: ${msg}`);
      if (Object.keys(e).join() !== 'id,title,summary,when,keywords,body,sources,reviewed,evidence') say('fields');
      const { problems } = checkEntry(e, e.id);
      if (problems.length) say(JSON.stringify(problems));
      if (e.keywords.length < 8 || new Set(e.keywords).size !== e.keywords.length) say('keywords');
      if (e.sources.length < 2 || e.sources.some((s) => !s.startsWith('https://'))) say('sources');
      if (e.reviewed !== '2026-12-31') say(`reviewed=${e.reviewed}`);
      if (e.evidence !== 'tested') say(`evidence=${e.evidence}`);

      const heads = [...e.body.replace(/^```[\s\S]*?^```$/gm, '').matchAll(/^## (.+)$/gm)].map((h) => h[1]!);
      if (heads.join(',') !== 'Decision,Alternatives,Worked example,Failure modes,Checks,Limits') {
        say(`headings=${heads.join(',')}`);
      }
      const section = (name: string) => e.body.split(`\n## ${name}\n`)[1]?.split('\n## ')[0] ?? '';
      const failures = section('Failure modes').match(/^- .*$/gm) ?? [];
      if (failures.length < 4) say('too few failure modes');
      for (const f of failures) {
        if (!f.includes('Symptom:') || !f.includes('Cause:') || !f.includes('Fix:')) {
          say(`failure missing Symptom/Cause/Fix: ${f.slice(0, 60)}`);
        }
      }
      const checks = section('Checks').match(/^- .*$/gm) ?? [];
      if (checks.length < 4) say('too few checks');
      if (!checks.at(-1)?.includes('tests/unit/knowledge/engines-19.test.ts')) say('missing proof line');
      for (const c of checks.slice(0, -1)) if (!/\d/.test(c)) say(`check lacks number: ${c}`);
      if (e.body.length > 8500) say(`body too long: ${e.body.length}`);

      const allText = [e.title, e.summary, e.when, e.body, ...e.keywords, ...e.sources].join('\n');
      if (/[\u2013\u2014]/.test(allText)) say('contains em or en dash');
      if (/\b[A-Z]:[\\/]|\/home\/|\/Users\//.test(allText)) say('contains local path');
      if (/\b(claude|chatgpt|openai|gemini|copilot|codex)\b/i.test(allText)) say('mentions AI assistant');
      if (!e.id.startsWith('roblox/') && /\broblox\/[a-z-]+\/[a-z0-9-]+/.test(allText)) {
        say('non-roblox guide references a roblox guide id');
      }
    }
    expect(bad).toEqual([]);
  });

  it.skipIf(!existsSync(LAB))('provides 40-75 unique lowercase everyday words per guide in asked.json', () => {
    const asked = JSON.parse(readFileSync(path.join(LAB, 'asked.json'), 'utf8')) as Record<string, string>;
    expect(Object.keys(asked).sort()).toEqual(EXPECTED_IDS);
    for (const [id, line] of Object.entries(asked)) {
      expect(line, id).toMatch(/^[a-z0-9 ]+$/);
      const words = line.split(' ').filter(Boolean);
      expect(words.length, `${id} has ${words.length} words`).toBeGreaterThanOrEqual(40);
      expect(words.length, `${id} has ${words.length} words`).toBeLessThanOrEqual(75);
      expect(new Set(words).size, `${id} has duplicate words`).toBe(words.length);
    }
  });

  it('has zero 9-word prose overlap with any other pack and no duplicate ids', () => {
    const nineGrams = (e: Entry) => {
      const words = e.body
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/^- Proof:.*$/gm, ' ')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean);
      const out = new Set<string>();
      for (let i = 0; i <= words.length - 9; i++) out.add(words.slice(i, i + 9).join(' '));
      return out;
    };
    const others = readdirSync(PACKS)
      .filter((f) => f.endsWith('.json') && f !== 'engines-19.json')
      .flatMap(readPack);
    const seen = new Map<string, string>();
    for (const o of others) for (const g of nineGrams(o)) seen.set(g, o.id);
    const overlaps: string[] = [];
    for (const e of entries) {
      for (const g of nineGrams(e)) {
        if (seen.has(g)) overlaps.push(`${e.id} vs ${seen.get(g)}: ${g}`);
        seen.set(g, e.id);
      }
    }
    expect(overlaps).toEqual([]);
    expect(others.filter((o) => entries.some((e) => e.id === o.id))).toEqual([]);
  });

  it.skipIf(!existsSync(LAB))('matches build.mjs --check', () => {
    const res = spawnSync(process.execPath, [path.join(LAB, 'build.mjs'), '--check'], { encoding: 'utf8' });
    expect(res.status).toBe(0);
    expect(res.stdout + res.stderr).toContain('up to date');
  });
});

describe('search ranking: first hit for own questions, no theft of neighbours', () => {
  const catalog = bundledKnowledge();
  const ask = (query: string, workspace: WorkspaceId, allowRoblox = workspace === 'roblox') =>
    searchKnowledge(catalog, { query, workspace }, { allowRoblox, workspaces: [workspace] }, new Date('2026-12-31'));

  const OWN_QUESTIONS: [string, WorkspaceId, string][] = [
    [
      'unity 6 adaptive probe volumes light leaks bleeding through interior wall',
      'game',
      'game/engine-unity/apv-light-leaks',
    ],
    [
      'unity 6 hdrp urp material checks srgb normal map mipmap streaming project auditor',
      'game',
      'game/engine-unity/hdrp-urp-material-checks',
    ],
    [
      'godot 4 global illumination debug draw normal buffer overdraw and hdr output limits',
      'game',
      'game/engine-godot/gi-debug-views-and-hdr',
    ],
    [
      'unreal engine 5.9 lumen virtual shadow maps wpo invalidation and tsr buffers',
      'game',
      'game/engine-unreal/lumen-vsm-and-tsr-buffers',
    ],
    [
      'blender eevee light probe volume spatial reuse and shadow leaks through thin wall',
      'game',
      'game/lighting/blender-eevee-probes-and-shadows',
    ],
    [
      'roblox surfaceappearance tintmask premultiplied alpha normal map and microprofiler gpu bar',
      'roblox',
      'roblox/lighting/surfaceappearance-and-microprofiler',
    ],
    [
      'reading a renderdoc gpu frame capture nan inf display pixel history pipeline state',
      'game',
      'game/performance/reading-a-renderdoc-capture',
    ],
    [
      'save data format and schema version upgrade migration in unity unreal godot and roblox',
      'game',
      'game/save-systems/engine-save-formats-and-upgrades',
    ],
    [
      'automated play tests and screenshot regression tests in unity unreal godot and roblox',
      'game',
      'game/playtesting/automated-play-and-screenshot-tests',
    ],
  ];

  const PLAIN_QUESTIONS: [string, WorkspaceId, string][] = [
    ['my dark room in unity has outdoor sky leaking through the walls', 'game', 'game/engine-unity/apv-light-leaks'],
    [
      'why do my unity normal maps look blocky and metallic looks glossy plastic',
      'game',
      'game/engine-unity/hdrp-urp-material-checks',
    ],
    [
      'godot 3d scene has wrong lighting and hdr looks washed out on linux',
      'game',
      'game/engine-godot/gi-debug-views-and-hdr',
    ],
    [
      'unreal reflections boil and swaying foliage trees spike virtual shadows',
      'game',
      'game/engine-unreal/lumen-vsm-and-tsr-buffers',
    ],
    [
      'blender eevee interior room leaks sunlight from outside through the walls',
      'game',
      'game/lighting/blender-eevee-probes-and-shadows',
    ],
    [
      'roblox mesh texture has dark halos around alpha edges and gpu bar spikes',
      'roblox',
      'roblox/lighting/surfaceappearance-and-microprofiler',
    ],
    [
      'giant black boxes bloom across the screen how do i debug a renderdoc frame',
      'game',
      'game/performance/reading-a-renderdoc-capture',
    ],
    [
      'how should i upgrade old player save files after a patch without breaking them',
      'game',
      'game/save-systems/engine-save-formats-and-upgrades',
    ],
    [
      'how do i run headless automated playtests and screenshot diffs in ci',
      'game',
      'game/playtesting/automated-play-and-screenshot-tests',
    ],
  ];

  it('places each of the 9 guides first for its own plain-language question', () => {
    const misses: string[] = [];
    for (const [query, ws, expectedId] of [...OWN_QUESTIONS, ...PLAIN_QUESTIONS]) {
      const res = ask(query, ws);
      const top = res.hits[0]?.id ?? '(none)';
      if (top !== expectedId) misses.push(`${expectedId}: got ${top} for "${query}"`);
    }
    expect(misses).toEqual([]);
  });

  it('keeps Roblox guide hidden when allowRoblox is false', () => {
    const res = searchKnowledge(
      catalog,
      { query: 'roblox surfaceappearance tintmask microprofiler' },
      { allowRoblox: false, workspaces: ['game'] },
      new Date('2026-12-31'),
    );
    expect(res.hits.some((h) => h.id.startsWith('roblox/'))).toBe(false);
  });

  const NEIGHBOUR_QUESTIONS: [string, WorkspaceId, string][] = [
    [
      'unity assembly definitions addressables memory leak and srp batcher draw calls',
      'game',
      'game/engine-unity/apv-light-leaks',
    ],
    [
      'calculate texture memory vram budget before painting albedo and normal maps',
      'game',
      'game/engine-unity/hdrp-urp-material-checks',
    ],
    [
      'godot command line export template shader compilation stutter and threads',
      'game',
      'game/engine-godot/gi-debug-views-and-hdr',
    ],
    [
      'unreal asset manager soft references data validation and cook package automation',
      'game',
      'game/engine-unreal/lumen-vsm-and-tsr-buffers',
    ],
    [
      'remove fireflies and diagnose flicker in blender cycles animation',
      'game',
      'game/lighting/blender-eevee-probes-and-shadows',
    ],
    [
      'roblox color palette where players dangers and goals stand out clearly',
      'roblox',
      'roblox/lighting/surfaceappearance-and-microprofiler',
    ],
    [
      'read 99th percentile frame times instead of average fps when profiling',
      'game',
      'game/performance/reading-a-renderdoc-capture',
    ],
    [
      'atomic file rename and backup so a save file survives a power cut',
      'game',
      'game/save-systems/engine-save-formats-and-upgrades',
    ],
    [
      'how many new human playtesters do I need per round to get honest feedback',
      'game',
      'game/playtesting/automated-play-and-screenshot-tests',
    ],
  ];

  it('does not let any new guide steal a neighbouring question', () => {
    const stolen: string[] = [];
    for (const [query, ws, forbiddenNewId] of NEIGHBOUR_QUESTIONS) {
      const top = ask(query, ws).hits[0]?.id ?? '(none)';
      if (top === forbiddenNewId) stolen.push(`${forbiddenNewId} stole "${query}"`);
    }
    expect(stolen).toEqual([]);
  });
});

describe('worked examples run directly from engines-19.json', () => {
  it('1. game/engine-unity/apv-light-leaks: auditApvRoom catches thin walls, high bias and missing sky occlusion', async () => {
    const { auditApvRoom } = await loadJs('game/engine-unity/apv-light-leaks');
    const bad = auditApvRoom({
      minBrickSpacingM: 1.0,
      wallThicknessM: 0.2,
      normalBias: 1.4,
      viewBias: 0.8,
      leakReductionMode: 'None',
      dynamicSky: true,
      skyOcclusionBaked: false,
    });
    expect(bad.ok).toBe(false);
    expect(bad.issues.map((i: { code: string }) => i.code)).toEqual([
      'thin-wall',
      'high-normal-bias',
      'high-view-bias',
      'leak-reduction-off',
      'missing-sky-occlusion',
    ]);
    expect(bad.recommendedMaxBrickM).toBe(0.15);

    const fixed = auditApvRoom({
      minBrickSpacingM: 1.0,
      wallThicknessM: 0.2,
      usesRenderingLayerMask: true,
      normalBias: 0.33,
      viewBias: 0.1,
      leakReductionMode: 'Quality',
      dynamicSky: true,
      skyOcclusionBaked: true,
    });
    expect(fixed.ok).toBe(true);
    expect(fixed.issues).toEqual([]);
    expect(() => auditApvRoom({ minBrickSpacingM: 0, wallThicknessM: 0.5 })).toThrow();
  });

  it('2. game/engine-unity/hdrp-urp-material-checks: auditUnityMaterial catches sRGB data, BC1 normals, mipmaps and variants', async () => {
    const { auditUnityMaterial } = await loadJs('game/engine-unity/hdrp-urp-material-checks');
    const bad = auditUnityMaterial({
      name: 'HeroArmor',
      pipeline: 'HDRP',
      bentNormalUsedForSpecularOnly: true,
      shaderVariants: 512,
      textures: [
        { name: 'albedo', role: 'albedo', sRGB: false, format: 'BC7', mipmaps: true },
        { name: 'normal', role: 'normal', sRGB: true, format: 'BC1', mipmaps: false },
        {
          name: 'mask',
          role: 'mask',
          sRGB: true,
          format: 'BC7',
          mipmaps: true,
          streaming: true,
          isHero: true,
          mipMapPriority: 0,
        },
      ],
    });
    expect(bad.ok).toBe(false);
    expect(bad.issues).toHaveLength(8);

    const clean = auditUnityMaterial({
      name: 'HeroArmor',
      pipeline: 'HDRP',
      shaderVariants: 32,
      textures: [
        {
          name: 'albedo',
          role: 'albedo',
          sRGB: true,
          format: 'BC7',
          mipmaps: true,
          streaming: true,
          isHero: true,
          mipMapPriority: 2,
        },
        { name: 'normal', role: 'normal', sRGB: false, format: 'BC5', mipmaps: true },
        { name: 'mask', role: 'mask', sRGB: false, format: 'BC7', mipmaps: true },
      ],
    });
    expect(clean).toEqual({ ok: true, issues: [] });
  });

  it('3. game/engine-godot/gi-debug-views-and-hdr: godotHdrPlan and triageGodotGi match Godot 4.7 rules', async () => {
    const { godotHdrPlan, triageGodotGi } = await loadJs('game/engine-godot/gi-debug-views-and-hdr');
    for (const p of ['windows', 'macos', 'ios', 'visionos', 'linux-wayland']) {
      expect(godotHdrPlan({ renderer: 'forward_plus', platform: p }).hdr, p).toBe(true);
    }
    for (const p of ['linux-x11', 'android', 'web']) {
      expect(godotHdrPlan({ renderer: 'forward_plus', platform: p }).hdr, p).toBe(false);
    }
    expect(godotHdrPlan({ renderer: 'compatibility', platform: 'windows' }).hdr).toBe(false);

    expect(triageGodotGi({ renderer: 'forward_plus', normalBufferWrong: true }).stage).toBe('mesh-or-normal-map');
    expect(triageGodotGi({ renderer: 'forward_plus', overdrawBright: true }).stage).toBe('overdraw');
    expect(triageGodotGi({ renderer: 'forward_plus', persistsWithGiOff: true }).stage).toBe('direct-light-or-shadow');
    expect(
      triageGodotGi({ renderer: 'forward_plus', giMethod: 'voxelgi', wallThicknessM: 0.1, voxelSizeM: 0.25 }).stage,
    ).toBe('gi-thin-wall-leak');
    expect(
      triageGodotGi({ renderer: 'forward_plus', giMethod: 'voxelgi', wallThicknessM: 0.4, voxelSizeM: 0.25 }).stage,
    ).toBe('gi-tuning');
  });

  it('4. game/engine-unreal/lumen-vsm-and-tsr-buffers: tsrFeedMpPerSec and auditUnrealFrame match Epic UE 5.9 docs', async () => {
    const { tsrFeedMpPerSec, auditUnrealFrame } = await loadJs('game/engine-unreal/lumen-vsm-and-tsr-buffers');
    expect(tsrFeedMpPerSec({ displayWidth: 3840, displayHeight: 2160, screenPercentage: 50, fps: 60 })).toBe(124.4);
    expect(tsrFeedMpPerSec({ displayWidth: 3840, displayHeight: 2160, screenPercentage: 58, fps: 60 })).toBe(167.4);

    const churn = auditUnrealFrame({
      bufferLooksWrong: true,
      hasAnimatedWpo: true,
      wpoDisableDistanceCm: 0,
      shadowCacheInvalidation: 'Auto',
      displayWidth: 3840,
      displayHeight: 2160,
      screenPercentage: 35,
      fps: 60,
    });
    expect(churn.ok).toBe(false);
    expect(churn.issues.map((i: { stage: string }) => i.stage)).toEqual([
      'material-buffer',
      'vsm-page-churn',
      'tsr-low-feed',
    ]);

    const frozen = auditUnrealFrame({
      hasAnimatedWpo: true,
      shadowCacheInvalidation: 'Rigid',
      visibleShadowMotion: true,
      displayWidth: 3840,
      displayHeight: 2160,
      screenPercentage: 50,
      fps: 60,
    });
    expect(frozen.issues.map((i: { stage: string }) => i.stage)).toEqual(['vsm-frozen-shadow']);

    const clean = auditUnrealFrame({
      hasAnimatedWpo: true,
      wpoDisableDistanceCm: 2500,
      shadowCacheInvalidation: 'Auto',
      displayWidth: 3840,
      displayHeight: 2160,
      screenPercentage: 58,
      fps: 60,
    });
    expect(clean.ok).toBe(true);
  });

  it('5. game/lighting/blender-eevee-probes-and-shadows: runs the extracted Python in real headless Blender', () => {
    const blender = findBlender();
    expect(blender, 'Blender must be installed on this PC to prove tested status').toBeTruthy();
    const py = codeBlock('game/lighting/blender-eevee-probes-and-shadows', 'python');
    const modPath = path.join(temp, 'eevee_audit.py');
    const harnessPath = path.join(temp, 'run_eevee_audit.py');
    writeFileSync(modPath, py, 'utf8');
    writeFileSync(
      harnessPath,
      [
        'import json, sys',
        `sys.path.insert(0, ${JSON.stringify(temp)})`,
        'import bpy',
        'from eevee_audit import audit_eevee_scene',
        'scene = bpy.context.scene',
        'scene.render.engine = "BLENDER_EEVEE"',
        'bpy.ops.object.select_all(action="SELECT")',
        'bpy.ops.object.delete()',
        // Faulty dark-room setup: thin wall plane, backface culling off, no probe, 512 shadow cube, high_bitdepth False.
        'bpy.ops.mesh.primitive_plane_add(size=4.0, location=(0, 0, 2))',
        'wall = bpy.context.active_object',
        'wall.name = "ExteriorWall"',
        'mat = bpy.data.materials.new("WallMat")',
        'mat.use_backface_culling = False',
        'wall.data.materials.append(mat)',
        'scene.eevee.shadow_cube_size = "512"',
        'scene.eevee.use_shadow_high_bitdepth = False',
        'bad = audit_eevee_scene(scene)',
        // Apply all fixes: thicken wall >= 0.25m, enable backface culling, add >= 4x4x4 volume probe, raise shadows.
        'bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 2))',
        'bpy.data.objects.remove(wall, do_unlink=True)',
        'thick = bpy.context.active_object',
        'thick.name = "ExteriorWall"',
        'thick.scale = (2.0, 0.25, 2.0)',
        'bpy.context.view_layer.update()',
        'mat.use_backface_culling = True',
        'thick.data.materials.append(mat)',
        'bpy.ops.object.lightprobe_add(type="GRID", location=(0, 0, 1))',
        'prb = bpy.context.active_object.data',
        'prb.grid_resolution_x = 6',
        'prb.grid_resolution_y = 6',
        'prb.grid_resolution_z = 4',
        'scene.eevee.shadow_cube_size = "1024"',
        'scene.eevee.use_shadow_high_bitdepth = True',
        'good = audit_eevee_scene(scene)',
        'print("KN19_BLENDER " + json.dumps({"bad": bad, "good": good}))',
      ].join('\n'),
      'utf8',
    );
    const run = spawnSync(
      blender!,
      ['--background', '--factory-startup', '--python-exit-code', '1', '--python', harnessPath],
      { encoding: 'utf8', timeout: 60_000 },
    );
    expect(run.status, run.stderr + run.stdout).toBe(0);
    const line = (run.stdout ?? '').split(/\r?\n/).find((l) => l.startsWith('KN19_BLENDER '));
    expect(line).toBeTruthy();
    const out = JSON.parse(line!.slice('KN19_BLENDER '.length)) as {
      bad: { version: string; ok: boolean; issues: string[] };
      good: { version: string; ok: boolean; issues: string[] };
    };
    expect(out.bad.ok).toBe(false);
    expect(out.bad.issues.length).toBeGreaterThanOrEqual(4);
    expect(out.bad.issues.join('\n')).toContain('ExteriorWall');
    expect(out.bad.issues.join('\n')).toContain('WallMat');
    expect(out.bad.issues.join('\n')).toContain('shadow_cube_size');
    expect(out.good.ok).toBe(true);
    expect(out.good.issues).toEqual([]);
  });

  it('6. roblox/lighting/surfaceappearance-and-microprofiler: catches alpha/normal traps and classifies GPU vs CPU spikes', async () => {
    const { auditSurfaceAppearance, triageMicroProfiler } = await loadJs(
      'roblox/lighting/surfaceappearance-and-microprofiler',
    );
    const bad = auditSurfaceAppearance({
      name: 'Shield',
      alphaMode: 'TintMask',
      premultipliedAlpha: true,
      hasNormalMap: true,
      normalSpace: 'directx-minus-y',
      exportedTangents: false,
    });
    expect(bad.ok).toBe(false);
    expect(bad.issues).toHaveLength(3);
    expect(
      auditSurfaceAppearance({
        name: 'Foliage',
        alphaMode: 'Transparency',
        premultipliedAlpha: false,
        hasNormalMap: false,
        stackedLayers: 5,
      }).ok,
    ).toBe(false);
    expect(
      auditSurfaceAppearance({
        name: 'Shield',
        alphaMode: 'TintMask',
        premultipliedAlpha: false,
        hasNormalMap: true,
        normalSpace: 'opengl-plus-y',
        exportedTangents: true,
      }),
    ).toEqual({ ok: true, issues: [] });

    expect(triageMicroProfiler({ cpuMs: 6, gpuMs: 9 }).bound).toBe('within-budget');
    expect(triageMicroProfiler({ cpuMs: 7, gpuMs: 24, shadowMs: 12 }).bound).toBe('gpu-shadows');
    expect(triageMicroProfiler({ cpuMs: 7, gpuMs: 24, transparentMs: 11 }).bound).toBe('gpu-overdraw');
    expect(triageMicroProfiler({ cpuMs: 7, gpuMs: 24 }).bound).toBe('gpu-shading');
    expect(triageMicroProfiler({ cpuMs: 25, gpuMs: 10 }).bound).toBe('cpu-script-or-scene');
  });

  it('7. game/performance/reading-a-renderdoc-capture: scans NaN/Inf/negatives and isolates pipeline faults', async () => {
    const { scanHdrBuffer, triageRenderDocCapture } = await loadJs('game/performance/reading-a-renderdoc-capture');
    const hdr = scanHdrBuffer([0.5, 0.5, 0.5, 1, Number.NaN, 0.2, 0.2, 1, Number.POSITIVE_INFINITY, -0.1, 0, 1]);
    expect(hdr).toEqual({ nanPixels: 1, infPixels: 1, negPixels: 1, firstBadPixel: 1 });

    expect(triageRenderDocCapture({ vsInValid: false }).stage).toBe('mesh-vs-in');
    expect(triageRenderDocCapture({ vsInValid: true, vsOutValid: false }).stage).toBe('vertex-shader');
    expect(triageRenderDocCapture({ preBloomRgba: [0.1, Number.NaN, 0.1, 1] }).stage).toBe('pre-bloom-nan-inf');
    expect(
      triageRenderDocCapture({ srvBindings: [{ slot: 't1', role: 'data', format: 'BC7_UNORM_SRGB' }] }).stage,
    ).toBe('pipeline-srv-format');
    expect(
      triageRenderDocCapture({ pixelHistory: [{ eventId: 412, passed: false, reason: 'Depth Test Failed' }] }),
    ).toMatchObject({ stage: 'pixel-history-rejected', eventId: 412 });
    expect(triageRenderDocCapture({}).stage).toBe('shader-debug');
  });

  it('8. game/save-systems/engine-save-formats-and-upgrades: blocks unsafe engine formats and upgrades schemas cleanly', async () => {
    const { checkEngineSaveChoice, upgradeSave } = await loadJs('game/save-systems/engine-save-formats-and-upgrades');
    expect(
      checkEngineSaveChoice({ engine: 'godot', format: 'tres', hasSchemaVersion: true, keepsGoldenFixtures: true }).ok,
    ).toBe(false);
    expect(
      checkEngineSaveChoice({
        engine: 'unity',
        format: 'playerprefs',
        hasSchemaVersion: true,
        keepsGoldenFixtures: true,
      }).ok,
    ).toBe(false);
    expect(
      checkEngineSaveChoice({ engine: 'roblox', format: 'setasync', hasSchemaVersion: true, keepsGoldenFixtures: true })
        .ok,
    ).toBe(false);
    expect(
      checkEngineSaveChoice({
        engine: 'unreal',
        format: 'usavegame',
        hasSchemaVersion: true,
        keepsGoldenFixtures: true,
      }),
    ).toEqual({
      ok: true,
      issues: [],
    });

    const v1 = { schemaVersion: 1, gold: 50, hp: 100 };
    const migrations = {
      1: (d: { gold: number; hp: number }) => ({ ...d, currencies: { gold: d.gold } }),
      2: (d: { currencies: { gold: number }; hp: number }) => ({ ...d, maxHp: d.hp }),
    };
    const up = upgradeSave(v1, { currentVersion: 3, migrations });
    expect(up).toEqual({
      status: 'ok',
      steps: ['1->2', '2->3'],
      data: { schemaVersion: 3, gold: 50, hp: 100, currencies: { gold: 50 }, maxHp: 100 },
    });
    expect(v1.schemaVersion).toBe(1); // source fixture not mutated
    expect(upgradeSave({ schemaVersion: 5 }, { currentVersion: 3, migrations })).toMatchObject({
      status: 'newer-version',
      foundVersion: 5,
    });
  });

  it('9. game/playtesting/automated-play-and-screenshot-tests: compares RGB frames with masks and runs deterministic playtests', async () => {
    const { compareScreenshot, runPlaytestScript } = await loadJs(
      'game/playtesting/automated-play-and-screenshot-tests',
    );
    const w = 16;
    const h = 16;
    const base = new Uint8Array(w * h * 3).fill(120);
    const noisy = new Uint8Array(base);
    noisy[0] = 123; // within tolerance 4
    // Put a wild clock change inside masked region (x: 0..3, y: 0..3)
    const masked = new Uint8Array(base);
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) masked[(y * w + x) * 3] = 250;
    // Put an unmasked regression at (10, 10)
    const broken = new Uint8Array(base);
    broken[(10 * w + 10) * 3] = 240;

    expect(compareScreenshot(noisy, base, { width: w, height: h }).ok).toBe(true);
    expect(compareScreenshot(masked, base, { width: w, height: h, masks: [{ x: 0, y: 0, w: 4, h: 4 }] }).ok).toBe(true);
    const failShot = compareScreenshot(broken, base, { width: w, height: h, maxDiffFraction: 0.001 });
    expect(failShot.ok).toBe(false);
    expect(failShot.diffPixels).toBe(1);

    const step = (s: { x: number; hp: number; done: boolean }, a: string) =>
      a === 'move' ? { ...s, x: s.x + 1 } : a === 'damage' ? { ...s, hp: s.hp - 50 } : { ...s, done: true };
    const invariants = [{ name: 'alive', check: (s: { hp: number }) => s.hp > 0 }];
    expect(
      runPlaytestScript({
        initialState: { x: 0, hp: 100, done: false },
        step,
        actions: ['move', 'damage', 'finish'],
        invariants,
      }).ok,
    ).toBe(true);
    expect(
      runPlaytestScript({
        initialState: { x: 0, hp: 100, done: false },
        step,
        actions: ['move', 'damage', 'damage'],
        invariants,
      }),
    ).toMatchObject({ ok: false, failedAtTick: 2, invariant: 'alive' });
  });
});
