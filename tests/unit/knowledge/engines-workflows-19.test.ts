// Verifies electron/knowledge/packs/engines-workflows-19.json: format, zero 9-word overlap with every other pack,
// search ranking (first hit for own questions, no theft of neighbours), and execution of all 6 worked examples
// extracted directly from the generated pack.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { bundledKnowledge } from '../../../electron/knowledge/catalog';
import { searchKnowledge } from '../../../electron/knowledge/retrieve';
import { checkEntry } from '../../../electron/knowledge/schema';
import type { WorkspaceId } from '../../../electron/shared/workspace';

const ROOT = path.join(import.meta.dirname, '../../..');
const PACKS = path.join(ROOT, 'electron/knowledge/packs');
const LAB = path.join(ROOT, 'tests/qa/kn19-engine-workflows');

// Overlay the sidecar everyday words so search tests reflect post-merge behaviour without touching shared asked.ts.
vi.mock('../../../electron/knowledge/asked', async (original) => {
  const { ASKED } = await original<{ ASKED: Record<string, string> }>();
  const file = path.join(import.meta.dirname, '../../qa/kn19-engine-workflows/asked.json');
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
const entries = readPack('engines-workflows-19.json');

const EXPECTED_IDS = [
  'game/architecture/merging-scenes-and-agent-safe-edits',
  'game/materials/engine-texture-formats-and-streaming',
  'game/performance/separating-shader-loading-and-gc-stutter',
  'game/release/engine-versions-and-safe-upgrades',
  'game/release/headless-builds-and-ci-failures',
  'game/rendering/choosing-a-render-path-2026',
];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Code = any;
const jsBlock = (id: string): string => {
  const entry = entries.find((e) => e.id === id);
  if (!entry) throw new Error(`missing guide ${id}`);
  return [...entry.body.matchAll(/^```js\n([\s\S]*?)^```$/gm)].map((m) => m[1]!).join('\n');
};
async function loadJs(id: string): Promise<Record<string, Code>> {
  const src = jsBlock(id);
  if (!src.trim()) throw new Error(`no js block in ${id}`);
  const b64 = Buffer.from(src).toString('base64');
  return (await import(/* @vite-ignore */ `data:text/javascript;base64,${b64}`)) as Record<string, Code>;
}

describe('engines-workflows-19 pack structure and hygiene', () => {
  it('loads cleanly through bundledKnowledge and satisfies schema and style rules for all 6 guides', () => {
    const catalog = bundledKnowledge();
    expect(catalog.problems.filter((p) => p.where.startsWith('engines-workflows-19.json'))).toEqual([]);
    expect(entries.map((e) => e.id).sort()).toEqual(EXPECTED_IDS);

    const bad: string[] = [];
    for (const e of entries) {
      const say = (msg: string) => bad.push(`${e.id}: ${msg}`);
      if (Object.keys(e).join() !== 'id,title,summary,when,keywords,body,sources,reviewed,evidence') say('fields');
      const { problems } = checkEntry(e, e.id);
      if (problems.length) say(JSON.stringify(problems));
      if (e.keywords.length < 8 || new Set(e.keywords).size !== e.keywords.length) say('keywords');
      if (e.sources.length < 4 || e.sources.some((s) => !s.startsWith('https://'))) say('sources');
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
      if (!checks.at(-1)?.includes('tests/unit/knowledge/engines-workflows-19.test.ts')) say('missing proof line');
      for (const c of checks.slice(0, -1)) if (!/\d/.test(c)) say(`check lacks number: ${c}`);
      if (e.body.length > 8500) say(`body too long: ${e.body.length}`);

      const allText = [e.title, e.summary, e.when, e.body, ...e.keywords, ...e.sources].join('\n');
      if (/[\u2013\u2014]/.test(allText)) say('contains em or en dash');
      if (/\b[A-Z]:[\\/]|\/home\/|\/Users\//.test(allText)) say('contains local path');
      if (/\b(claude|chatgpt|openai|gemini|copilot|codex)\b/i.test(allText)) say('mentions AI assistant');
      if (/\broblox\/[a-z-]+\/[a-z0-9-]+/.test(allText)) say('non-roblox guide references a roblox guide id');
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
      .filter((f) => f.endsWith('.json') && f !== 'engines-workflows-19.json')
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
  const ask = (query: string, workspace: WorkspaceId = 'game') =>
    searchKnowledge(
      catalog,
      { query, workspace },
      { allowRoblox: false, workspaces: [workspace] },
      new Date('2026-12-31'),
    );

  const OWN_QUESTIONS: [string, string][] = [
    [
      'headless build commands exit codes and silent green ci failures in unity unreal and godot',
      'game/release/headless-builds-and-ci-failures',
    ],
    [
      'my unity ci build exits 0 even when tests fail and godot headless script error still passes',
      'game/release/headless-builds-and-ci-failures',
    ],
    [
      'tell shader compilation loading and garbage collection stutter apart across unity unreal and godot',
      'game/performance/separating-shader-loading-and-gc-stutter',
    ],
    [
      'game hitches during play how do I distinguish shader compile stutter from loading or gc spikes',
      'game/performance/separating-shader-loading-and-gc-stutter',
    ],
    [
      'merging scenes prefabs and blueprints with smart merge ofpa uid sidecars and coding agent safe edits',
      'game/architecture/merging-scenes-and-agent-safe-edits',
    ],
    [
      'what files can a coding agent safely edit in unity unreal and godot without corrupting scenes',
      'game/architecture/merging-scenes-and-agent-safe-edits',
    ],
    [
      'choose render path unity 6.7 urp hdrp built in deprecation unreal deferred forward godot compatibility',
      'game/rendering/choosing-a-render-path-2026',
    ],
    [
      'should I pick urp or hdrp now that unity announced the end of built in and hdrp',
      'game/rendering/choosing-a-render-path-2026',
    ],
    [
      'engine texture compression formats bc7 astc etc2 basis universal and mipmap streaming pools',
      'game/materials/engine-texture-formats-and-streaming',
    ],
    [
      'unity mipmap streaming exceeds memory budget with max level reduction and godot pixel art smears',
      'game/materials/engine-texture-formats-and-streaming',
    ],
    [
      'engine version support windows unity 6.7 lts unreal 5.9 godot 4.8 and safe project upgrades',
      'game/release/engine-versions-and-safe-upgrades',
    ],
    [
      'which version of unity unreal or godot should I lock for shipping and how do I upgrade safely',
      'game/release/engine-versions-and-safe-upgrades',
    ],
  ];

  it('places each of the 6 guides first for both direct and plain-language questions', () => {
    const misses: string[] = [];
    for (const [query, expectedId] of OWN_QUESTIONS) {
      const top = ask(query).hits[0]?.id ?? '(none)';
      if (top !== expectedId) misses.push(`${expectedId}: got ${top} for "${query}"`);
    }
    expect(misses).toEqual([]);
  });

  const NEIGHBOUR_QUESTIONS: [string, string][] = [
    [
      'automated play tests and screenshot regression diffs with tolerance masks',
      'game/release/headless-builds-and-ci-failures',
    ],
    [
      'unity domain reload static state left over between runs and object pooling',
      'game/performance/separating-shader-loading-and-gc-stutter',
    ],
    [
      'unity assembly definitions addressables memory release and srp batcher draw calls',
      'game/architecture/merging-scenes-and-agent-safe-edits',
    ],
    [
      'unity 6 adaptive probe volumes light leaks bleeding through thin walls',
      'game/rendering/choosing-a-render-path-2026',
    ],
    [
      'ktx2 file header uastc etc1s codec choice for each material map',
      'game/materials/engine-texture-formats-and-streaming',
    ],
    [
      'check console developer program access xbox playstation switch before promising a console port',
      'game/release/engine-versions-and-safe-upgrades',
    ],
  ];

  it('does not let any new guide steal a neighbouring question', () => {
    const stolen: string[] = [];
    for (const [query, forbiddenId] of NEIGHBOUR_QUESTIONS) {
      const top = ask(query).hits[0]?.id ?? '(none)';
      if (top === forbiddenId) stolen.push(`${forbiddenId} stole "${query}"`);
    }
    expect(stolen).toEqual([]);
  });
});

describe('worked examples run directly from engines-workflows-19.json', () => {
  it('1. game/release/headless-builds-and-ci-failures: catches CLI traps and silent-green CI runs', async () => {
    const { validateHeadlessJob, evaluateCiRun } = await loadJs('game/release/headless-builds-and-ci-failures');
    expect(
      validateHeadlessJob({ engine: 'unity', task: 'test', withQuit: true, usedLegacyHubHeadless: true }).issues,
    ).toHaveLength(2);
    expect(validateHeadlessJob({ engine: 'unity', task: 'screenshot', noGraphics: true }).ok).toBe(false);
    expect(validateHeadlessJob({ engine: 'unreal', task: 'screenshot', noGraphics: true }).ok).toBe(false);
    expect(
      validateHeadlessJob({ engine: 'godot', task: 'export', ranImportFirst: false, outputDirExists: false }).issues,
    ).toHaveLength(2);
    expect(validateHeadlessJob({ engine: 'unity', task: 'test', withQuit: false, noGraphics: true }).ok).toBe(true);
    expect(() => validateHeadlessJob({ engine: 'unknown', task: 'build' })).toThrow(/unknown engine/);

    expect(
      evaluateCiRun({
        engine: 'unity',
        exitCode: 0,
        nunitXml: '<test-run total="14" passed="12" failed="2" />',
      }).passed,
    ).toBe(false);
    expect(
      evaluateCiRun({
        engine: 'unity',
        exitCode: 0,
        nunitXml: '<test-run total="0" passed="0" failed="0" />',
      }).passed,
    ).toBe(false);
    expect(
      evaluateCiRun({
        engine: 'godot',
        exitCode: 0,
        logText: 'SCRIPT ERROR: Invalid call on Nil',
      }).passed,
    ).toBe(false);
    expect(
      evaluateCiRun({
        engine: 'unreal',
        exitCode: 0,
        reportJson: { succeeded: 12, failed: 0 },
        artifactExists: true,
      }).passed,
    ).toBe(true);
  });

  it('2. game/performance/separating-shader-loading-and-gc-stutter: separates PSO, loading and GC spikes', async () => {
    const { diagnoseStutter } = await loadJs('game/performance/separating-shader-loading-and-gc-stutter');
    expect(diagnoseStutter({ engine: 'unreal', coldMaxSpikeMs: 65, warmMaxSpikeMs: 14 }).classification).toBe(
      'shader-pso',
    );
    expect(
      diagnoseStutter({
        engine: 'godot',
        renderer: 'compatibility',
        coldMaxSpikeMs: 55,
        warmMaxSpikeMs: 13,
      }).classification,
    ).toBe('shader-pso-compatibility');
    expect(
      diagnoseStutter({
        engine: 'godot',
        coldMaxSpikeMs: 42,
        warmMaxSpikeMs: 41,
        correlatesWithSpawnOrZone: true,
      }).classification,
    ).toBe('sync-loading');
    expect(
      diagnoseStutter({
        engine: 'unity',
        coldMaxSpikeMs: 36,
        warmMaxSpikeMs: 35,
        periodicCadenceSec: 60,
        gcAllocBytesPerFrame: 2048,
      }).classification,
    ).toBe('gc-cadence');
    expect(
      diagnoseStutter({
        engine: 'unreal',
        coldMaxSpikeMs: 70,
        warmMaxSpikeMs: 40,
        correlatesWithSpawnOrZone: true,
        periodicCadenceSec: 60,
      }).classification,
    ).toBe('mixed');
    expect(diagnoseStutter({ engine: 'unity', coldMaxSpikeMs: 14, warmMaxSpikeMs: 14 }).classification).toBe(
      'within-budget',
    );
  });

  it('3. game/architecture/merging-scenes-and-agent-safe-edits: blocks unsafe diffs and orphaned sidecars', async () => {
    const { auditAgentDiff } = await loadJs('game/architecture/merging-scenes-and-agent-safe-edits');
    expect(
      auditAgentDiff({
        engine: 'unreal',
        touched: ['Content/Maps/Main.umap', 'Saved/Logs/run.log'],
        editorBridgeUsed: false,
      }).issues,
    ).toHaveLength(2);
    expect(
      auditAgentDiff({
        engine: 'unreal',
        touched: ['Source/Game/Weapon.cpp', 'Content/BP_Weapon.uasset'],
        editorBridgeUsed: true,
      }).ok,
    ).toBe(true);
    expect(
      auditAgentDiff({
        engine: 'unity',
        touched: ['Assets/Scripts/Hero.cs', 'Assets/Scenes/Main.unity'],
        moved: [{ from: 'Assets/Scripts/Player.cs', to: 'Assets/Scripts/Hero.cs' }],
        editorBridgeUsed: false,
      }).issues,
    ).toHaveLength(2);
    expect(
      auditAgentDiff({
        engine: 'godot',
        touched: ['scripts/hero.gd', '.godot/uid_cache.bin'],
        moved: [{ from: 'scripts/player.gd', to: 'scripts/hero.gd' }],
      }).issues,
    ).toHaveLength(2);
    expect(
      auditAgentDiff({
        engine: 'godot',
        touched: ['scripts/hero.gd', 'scripts/player.gd.uid', 'scripts/hero.gd.uid'],
        moved: [{ from: 'scripts/player.gd', to: 'scripts/hero.gd' }],
      }).ok,
    ).toBe(true);
  });

  it('4. game/rendering/choosing-a-render-path-2026: enforces Unity deprecations and Unreal/Godot limits', async () => {
    const { chooseRenderPath } = await loadJs('game/rendering/choosing-a-render-path-2026');
    expect(chooseRenderPath({ engine: 'unity', platform: 'pc' }).path).toBe('urp');
    const birp = chooseRenderPath({ engine: 'unity', platform: 'pc', existingPipeline: 'built-in' });
    expect(birp.path).toBe('urp-migrate');
    expect(birp.warnings[0]).toContain('Unity 7.0');
    const hdrpLong = chooseRenderPath({
      engine: 'unity',
      platform: 'pc',
      existingPipeline: 'hdrp',
      targetShipYear: 2029,
    });
    expect(hdrpLong.path).toBe('urp');
    expect(hdrpLong.warnings[0]).toContain('deprecated in Unity 7.0');
    expect(chooseRenderPath({ engine: 'unreal', platform: 'web', needsNaniteOrLumen: true }).warnings[0]).toContain(
      'Nanite',
    );
    expect(chooseRenderPath({ engine: 'unreal', platform: 'mobile-vr', needsMsaa: true }).path).toBe('mobile-forward');
    expect(chooseRenderPath({ engine: 'godot', platform: 'web' }).path).toBe('compatibility');
    expect(chooseRenderPath({ engine: 'godot', platform: 'mobile-vr' }).path).toBe('mobile');
  });

  it('5. game/materials/engine-texture-formats-and-streaming: picks formats and flags streaming traps', async () => {
    const { planTextureBudget } = await loadJs('game/materials/engine-texture-formats-and-streaming');
    expect(planTextureBudget({ engine: 'unity', platform: 'desktop', role: 'normal' }).format).toBe('BC5');
    expect(planTextureBudget({ engine: 'unity', platform: 'desktop', role: 'hdr', isFloatHdr: true }).format).toBe(
      'BC6H',
    );
    expect(planTextureBudget({ engine: 'unity', platform: 'ios', role: 'hero' }).format).toBe('ASTC_4x4');
    const overrun = planTextureBudget({
      engine: 'unity',
      platform: 'android',
      role: 'environment',
      budgetMb: 100,
      nonStreamedMb: 85,
      minResidentStreamedMb: 30,
      maxLevelReduction: 1,
    });
    expect(overrun.ok).toBe(false);
    expect(overrun.issues[0]).toContain('Max Level Reduction');
    expect(planTextureBudget({ engine: 'godot', platform: 'desktop', role: 'ui', isPixelArt: true }).format).toBe(
      'Lossless',
    );
    expect(
      planTextureBudget({
        engine: 'godot',
        platform: 'desktop',
        role: 'hdr',
        isFloatHdr: true,
        useBasisUniversal: true,
      }).ok,
    ).toBe(false);
    expect(
      planTextureBudget({ engine: 'unreal', platform: 'desktop', role: 'albedo', budgetMb: 512, nonStreamedMb: 600 })
        .ok,
    ).toBe(false);
  });

  it('6. game/release/engine-versions-and-safe-upgrades: flags EOL, pre-release and unsafe upgrades', async () => {
    const { auditEngineVersionPlan } = await loadJs('game/release/engine-versions-and-safe-upgrades');
    expect(auditEngineVersionPlan({ engine: 'godot', version: '4.9-dev1' }).ok).toBe(false);
    expect(auditEngineVersionPlan({ engine: 'unity', version: '6.0 LTS' }).ok).toBe(false);
    expect(auditEngineVersionPlan({ engine: 'unity', version: '6000.6' }).ok).toBe(false);
    expect(
      auditEngineVersionPlan({
        engine: 'unity',
        version: '6.7 LTS',
        isUpgrade: true,
        onMainBranch: true,
        hasRollbackTag: false,
        hasCleanCiBuild: false,
      }).issues,
    ).toHaveLength(3);
    expect(
      auditEngineVersionPlan({
        engine: 'unity',
        version: '6.7 LTS',
        isUpgrade: true,
        onMainBranch: false,
        hasRollbackTag: true,
        hasCleanCiBuild: true,
      }).ok,
    ).toBe(true);
    expect(auditEngineVersionPlan({ engine: 'unreal', version: '5.9' }).ok).toBe(true);
    expect(auditEngineVersionPlan({ engine: 'godot', version: '4.8' }).ok).toBe(true);
  });
});
