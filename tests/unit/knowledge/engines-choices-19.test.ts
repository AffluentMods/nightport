// Verifies electron/knowledge/packs/engines-choices-19.json: format, 6000-8500 body length, zero 9-word overlap
// with every other pack, search ranking (first hit for own questions, no theft of neighbours), and execution of
// all 4 worked examples extracted directly from the pack.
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
const LAB = path.join(ROOT, 'tests/qa/kn19-engine-choices');

// Overlay sidecar everyday words so search tests match post-merge behaviour without editing shared asked.ts.
vi.mock('../../../electron/knowledge/asked', async (original) => {
  const { ASKED } = await original<{ ASKED: Record<string, string> }>();
  const file = path.join(import.meta.dirname, '../../qa/kn19-engine-choices/asked.json');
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
const entries = readPack('engines-choices-19.json');

const EXPECTED_IDS = [
  'game/accessibility/engine-input-subtitles-and-screen-readers',
  'game/multiplayer-netcode/engine-multiplayer-stacks-and-limits',
  'game/release/choosing-an-engine-small-team',
  'game/release/engine-licences-and-fees-2026',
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

describe('engines-choices-19 pack structure and hygiene', () => {
  it('loads cleanly through bundledKnowledge and satisfies schema, 6000-8500 body length and style rules', () => {
    const catalog = bundledKnowledge();
    expect(catalog.problems.filter((p) => p.where.startsWith('engines-choices-19.json'))).toEqual([]);
    expect(entries.map((e) => e.id).sort()).toEqual(EXPECTED_IDS);

    const bad: string[] = [];
    for (const e of entries) {
      const say = (msg: string) => bad.push(`${e.id}: ${msg}`);
      if (Object.keys(e).join() !== 'id,title,summary,when,keywords,body,sources,reviewed,evidence') say('fields');
      const { problems } = checkEntry(e, e.id);
      if (problems.length) say(JSON.stringify(problems));
      if (e.keywords.length < 8 || new Set(e.keywords).size !== e.keywords.length) say('keywords');
      if (e.sources.length < 5 || e.sources.some((s) => !s.startsWith('https://'))) say('sources');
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
      if (!checks.at(-1)?.includes('tests/unit/knowledge/engines-choices-19.test.ts')) say('missing proof line');
      for (const c of checks.slice(0, -1)) if (!/\d/.test(c)) say(`check lacks number: ${c}`);
      if (e.body.length < 6000 || e.body.length > 8500) say(`body length ${e.body.length} outside 6000..8500`);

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
      .filter((f) => f.endsWith('.json') && f !== 'engines-choices-19.json')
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
      'input remapping text size subtitles and screen readers in unity 6.7 unreal 5.9 and godot 4.8',
      'game/accessibility/engine-input-subtitles-and-screen-readers',
    ],
    [
      'what do unity unreal and godot give natively for screen readers subtitles and key rebinding vs what I build',
      'game/accessibility/engine-input-subtitles-and-screen-readers',
    ],
    [
      'unity netcode ngo distributed authority vs unreal replication graph iris vs godot multiplayer hosted server',
      'game/multiplayer-netcode/engine-multiplayer-stacks-and-limits',
    ],
    [
      'when should a multiplayer game switch from a listen server to a dedicated hosted server in unity unreal or godot',
      'game/multiplayer-netcode/engine-multiplayer-stacks-and-limits',
    ],
    [
      'engine licences seat fees revenue thresholds unity pro unreal 5.9 eula and godot mit',
      'game/release/engine-licences-and-fees-2026',
    ],
    [
      'how much does unity pro cost above 200k and what is the unreal 5.9 royalty and 10m seat threshold',
      'game/release/engine-licences-and-fees-2026',
    ],
    [
      'choosing unity 6.7 unreal 5.9 or godot 4.8 for a small team of 1 to 5 people with reasons against each',
      'game/release/choosing-an-engine-small-team',
    ],
    [
      'which game engine should our 3 person indie studio pick for 2d mobile vr or 3d pc',
      'game/release/choosing-an-engine-small-team',
    ],
  ];

  it('places each of the 4 guides first for both direct and plain-language questions', () => {
    const misses: string[] = [];
    for (const [query, expectedId] of OWN_QUESTIONS) {
      const top = ask(query).hits[0]?.id ?? '(none)';
      if (top !== expectedId) misses.push(`${expectedId}: got ${top} for "${query}"`);
    }
    expect(misses).toEqual([]);
  });

  const NEIGHBOUR_QUESTIONS: [string, string][] = [
    [
      'keep combat cues legible without color or audio and avoid flashing over 3 flashes per second',
      'game/accessibility/engine-input-subtitles-and-screen-readers',
    ],
    [
      'client side prediction reconciliation and lag compensation rewind for high ping hits',
      'game/multiplayer-netcode/engine-multiplayer-stacks-and-limits',
    ],
    [
      'check console developer program access xbox playstation switch before promising a console port',
      'game/release/choosing-an-engine-small-team',
    ],
    [
      'how to upgrade an existing project safely to unity 6.7 unreal 5.9 or godot 4.8 on a branch',
      'game/release/engine-licences-and-fees-2026',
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

describe('worked examples run directly from engines-choices-19.json', () => {
  it('1. game/accessibility/engine-input-subtitles-and-screen-readers: catches missing engine switches and build gaps', async () => {
    const { auditEngineAccessibility } = await loadJs('game/accessibility/engine-input-subtitles-and-screen-readers');
    const ueBad = auditEngineAccessibility({
      engine: 'unreal',
      platforms: ['windows', 'android'],
      locales: ['en', 'fr'],
      builtRebindUiAndPersistence: false,
      maxTextScalePct: 120,
      ueSubtitlePluginEnabled: false,
      ueAccessibilityCvarEnabled: false,
      ueReliesOnBuiltInTts: true,
      labeledCustomControls: false,
      testedWithRealScreenReader: false,
    });
    expect(ueBad.ok).toBe(false);
    expect(ueBad.gaps.join('\n')).toContain('Accessibility.Enable=1');
    expect(ueBad.gaps.join('\n')).toContain('English only');
    expect(ueBad.gaps.join('\n')).toContain('Subtitles and Closed Captions');

    expect(auditEngineAccessibility({ engine: 'unity', builtSubtitleUi: false }).gaps.join('\n')).toContain('subtitle');
    expect(auditEngineAccessibility({ engine: 'godot', builtSubtitleUi: false }).gaps.join('\n')).toContain('subtitle');
    expect(
      auditEngineAccessibility({
        engine: 'godot',
        platforms: ['windows', 'android', 'ios'],
        builtRebindUiAndPersistence: true,
        maxTextScalePct: 200,
        builtSubtitleUi: true,
        labeledCustomControls: true,
        testedWithRealScreenReader: true,
      }),
    ).toEqual({ ok: true, gaps: [] });
  });

  it('2. game/multiplayer-netcode/engine-multiplayer-stacks-and-limits: matches stacks and dedicated-server triggers', async () => {
    const { selectMultiplayerStack } = await loadJs('game/multiplayer-netcode/engine-multiplayer-stacks-and-limits');
    const unityPvp = selectMultiplayerStack({
      engine: 'unity',
      maxPlayers: 32,
      competitivePvp: true,
      teamUsesDots: false,
    });
    expect(unityPvp.topology).toBe('dedicated-hosted-server');
    expect(unityPvp.warnings[0]).toContain('Distributed Authority');

    const unityDots = selectMultiplayerStack({
      engine: 'unity',
      maxPlayers: 64,
      competitivePvp: true,
      teamUsesDots: true,
    });
    expect(unityDots.stack).toBe('unity-netcode-entities');

    const ueLarge = selectMultiplayerStack({ engine: 'unreal', maxPlayers: 100, competitivePvp: true });
    expect(ueLarge.stack).toBe('unreal-replication-graph');
    const ueIris = selectMultiplayerStack({
      engine: 'unreal',
      maxPlayers: 100,
      competitivePvp: true,
      acceptsExperimental: true,
    });
    expect(ueIris.stack).toBe('unreal-iris-experimental');
    expect(ueIris.warnings[0]).toContain('Experimental');

    const godotCoop = selectMultiplayerStack({ engine: 'godot', maxPlayers: 4, competitivePvp: false });
    expect(godotCoop.topology).toBe('listen-server-or-relay');
    const godotPvp = selectMultiplayerStack({ engine: 'godot', maxPlayers: 24, competitivePvp: true });
    expect(godotPvp.topology).toBe('dedicated-hosted-server');
    expect(godotPvp.warnings[0]).toContain('prediction');
  });

  it('3. game/release/engine-licences-and-fees-2026: applies Dec 31 2026 thresholds and always disclaims legal advice', async () => {
    const { estimateEngineLicence } = await loadJs('game/release/engine-licences-and-fees-2026');
    const uPersonal = estimateEngineLicence({ engine: 'unity', seats: 3, trailingFinancesUsd: 150_000 });
    expect(uPersonal.notLegalAdvice).toBe(true);
    expect(uPersonal.tier).toBe('Unity Personal');
    expect(uPersonal.annualSeatCostUsd).toBe(0);

    const uPro = estimateEngineLicence({
      engine: 'unity',
      seats: 4,
      trailingFinancesUsd: 350_000,
      concurrentEditorsOnOneComputer: 4,
    });
    expect(uPro.tier).toBe('Unity Pro');
    expect(uPro.annualSeatCostUsd).toBe(9240);
    expect(uPro.flags[0]).toContain('Section 2.8');

    expect(estimateEngineLicence({ engine: 'unity', trailingFinancesUsd: 25_000_000 }).tier).toContain('Enterprise');
    expect(estimateEngineLicence({ engine: 'unity', isGame: false, trailingFinancesUsd: 1_500_000 }).tier).toContain(
      'Industry',
    );

    const ue5pct = estimateEngineLicence({ engine: 'unreal', isGame: true, productLifetimeGrossUsd: 2_000_000 });
    expect(ue5pct.lifetimeRoyaltyUsd).toBe(50_000);
    const ue35pct = estimateEngineLicence({
      engine: 'unreal',
      isGame: true,
      productLifetimeGrossUsd: 2_000_000,
      launchEverywhereWithEpic: true,
    });
    expect(ue35pct.lifetimeRoyaltyUsd).toBe(35_000);
    expect(
      estimateEngineLicence({ engine: 'unreal', isGame: false, seats: 5, trailingFinancesUsd: 5_000_000 })
        .annualSeatCostUsd,
    ).toBe(0);
    expect(
      estimateEngineLicence({ engine: 'unreal', isGame: false, seats: 5, trailingFinancesUsd: 12_000_000 })
        .annualSeatCostUsd,
    ).toBe(9250);

    const gMit = estimateEngineLicence({ engine: 'godot', seats: 5, productLifetimeGrossUsd: 5_000_000 });
    expect(gMit.annualSeatCostUsd).toBe(0);
    expect(gMit.lifetimeRoyaltyUsd).toBe(0);
    expect(gMit.flags[0]).toContain('MIT');
  });

  it('4. game/release/choosing-an-engine-small-team: ranks by archetype and returns reasons against every engine', async () => {
    const { chooseEngineForSmallTeam } = await loadJs('game/release/choosing-an-engine-small-team');
    const indie2d = chooseEngineForSmallTeam({
      teamSize: 2,
      archetype: '2d-pixel',
      targetsWeb: true,
      wantsZeroSeatFees: true,
      wantsZeroRoyalty: true,
      trailingFinancesUsd: 300_000,
    });
    expect(indie2d.recommended).toBe('godot');
    expect(indie2d.ranked.every((r: { reasonsAgainst: string[] }) => r.reasonsAgainst.length >= 1)).toBe(true);

    expect(chooseEngineForSmallTeam({ teamSize: 4, archetype: 'mobile-3d' }).recommended).toBe('unity');
    expect(chooseEngineForSmallTeam({ teamSize: 3, archetype: 'web-3d', targetsWeb: true }).recommended).toBe('unity');
    expect(
      chooseEngineForSmallTeam({
        teamSize: 5,
        archetype: 'high-end-3d-pc-console',
        needsNaniteOrLumen: true,
        largeCompetitivePvp: true,
      }).recommended,
    ).toBe('unreal');
  });
});
