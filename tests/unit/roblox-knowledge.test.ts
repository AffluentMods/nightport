import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { CardIndex, type CardRoot } from '../../electron/cards/index';
import { brainGetIndexTool, brainSearchTool, cardById, listCards } from '../../electron/cards/queries';
import type { Logger } from '../../electron/log';
import { BRIEFS_DIR, CRAFT_CARDS, CRAFT_DIR, specItOutPrompt } from '../../electron/roblox/craft';
import {
  VAULT_TEMPLATE_DOT_FILES,
  VAULT_TEMPLATE_ROOT,
  bundledVaultTemplate,
  robloxKnowledgePackFiles,
  seedRobloxKnowledgeVault,
  vaultTemplateFiles,
} from '../../electron/roblox/vault-template';
import { BUILTIN_SKILLS } from '../../electron/skills/builtin';
import { ROBLOX_SKILLS } from '../../electron/skills/roblox';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';

const NOW = new Date(2026, 11, 28);
const log = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
} as unknown as Logger;

const MEDIA_EXT = /\.(png|jpe?g|gif|webp|avif|mp3|wav|ogg|fbx|blend|rbxl|rbxlx|rbxm|rbxmx|zip|pdf|exe)$/i;

describe('Roblox knowledge seed, generated craft notes and 12 skills', () => {
  it('bundles the exact 152-file seed, 9 craft files and dot archive with no media or private notes', () => {
    const seed = bundledVaultTemplate();
    const seedPaths = Object.keys(seed).sort();
    expect(seedPaths).toHaveLength(152);
    expect(seedPaths.filter((p) => !p.endsWith('.md'))).toEqual(['01-system/bases/stale-rules.base']);

    const craftPaths = Object.keys(CRAFT_CARDS).sort();
    expect(craftPaths).toHaveLength(9);
    expect(craftPaths).toContain('_index.md');

    const pack = robloxKnowledgePackFiles();
    const packPaths = Object.keys(pack);
    expect(packPaths).toHaveLength(152 + 9 + Object.keys(VAULT_TEMPLATE_DOT_FILES).length);
    expect(packPaths.some((p) => MEDIA_EXT.test(p))).toBe(false);
    expect(packPaths.some((p) => /(^|\/)(human|00_Human_Rules)\//i.test(p))).toBe(false);

    // Reject traversal or malformed keys in vaultTemplateFiles.
    expect(
      vaultTemplateFiles({
        './vault-template/ok.md': 'ok',
        './vault-template/../escape.md': 'bad',
        'other/file.md': 'ignored',
      }),
    ).toEqual({ 'ok.md': 'ok' });

    // No em/en dashes across any bundled seed or craft text.
    for (const [rel, text] of Object.entries(pack)) {
      expect(text, rel).not.toMatch(/[\u2013\u2014]/);
    }
  });

  it('provides 12 Roblox skills scoped to game: roblox without globally registering them yet', () => {
    expect(ROBLOX_SKILLS).toHaveLength(12);
    const names = new Set<string>();
    const builtinNames = new Set(BUILTIN_SKILLS.map((s) => s.name));
    for (const skill of ROBLOX_SKILLS) {
      expect(skill.name).toMatch(/^roblox-/);
      expect(names.has(skill.name)).toBe(false);
      names.add(skill.name);
      expect(builtinNames.has(skill.name)).toBe(false);
      expect(skill.group).toBe('Games');
      expect(skill.game).toBe('roblox');
      expect(skill.title.trim().length).toBeGreaterThan(0);
      expect(skill.does.trim().length).toBeGreaterThan(0);
      expect(skill.when.trim().length).toBeGreaterThan(0);
      expect(skill.asks.length).toBeGreaterThan(0);
      expect(skill.steps.trim().length).toBeGreaterThan(0);
      expect(skill.steps).not.toMatch(/[\u2013\u2014]/);
    }

    // Reconciled device-tier RAM budget, explicit Studio target, and local-first checkpoints in skills.
    const budget = ROBLOX_SKILLS.find((s) => s.name === 'roblox-frame-budget')!;
    expect(budget.steps).toContain('700-800 MB');
    expect(budget.steps).toContain('1.1-1.3 GB');

    const slice = ROBLOX_SKILLS.find((s) => s.name === 'roblox-playable-slice')!;
    expect(slice.steps).toContain('list_roblox_studios');
    expect(slice.steps).toContain('studio_id');
    expect(slice.steps).toContain('NightportMarker');
    expect(slice.steps).toContain('GameId');
    expect(slice.steps).toContain('ambiguity or mismatch');
    expect(slice.steps).toContain('reselect studio_id');
    expect(slice.steps).toContain('local-first checkpoint');
    expect(slice.steps).toContain('live Studio test evidence');

    const playtest = ROBLOX_SKILLS.find((s) => s.name === 'roblox-playtest-notes')!;
    expect(playtest.steps).toContain('list_roblox_studios');
    expect(playtest.steps).toContain('studio_id');
    expect(playtest.steps).toContain('NightportMarker');
    expect(playtest.steps).toContain('GameId');
    expect(playtest.steps).toContain('reselecting studio_id');
    expect(playtest.steps).toContain('live Studio test evidence');

    const prompt = specItOutPrompt('Add a boss entrance');
    expect(prompt).toContain(`${CRAFT_DIR}/feature-brief.md`);
    expect(prompt).toContain(`${CRAFT_DIR}/_index.md`);
    expect(prompt).toContain(`${BRIEFS_DIR}/`);
  });

  it('reconciles stale counts, publishing sources, device budgets, Studio target, checkpoints and unverified labels', () => {
    const seed = bundledVaultTemplate();

    const coverage = seed['01-system/coverage-map.md']!;
    expect(coverage).toContain('36 rule cards in 15 chapters');
    expect(coverage).toContain('| 25 |');
    expect(coverage).toContain('| 50 |');
    expect(coverage).toContain('| 14 |');
    expect(coverage).toContain('8 craft cards + 1 index');
    expect(coverage).not.toContain('33 rule cards');
    expect(coverage).not.toContain('14 chapters');

    const publish = seed['10-playbook/12-live-ops-and-launch/R-12.01-publishing-prerequisites.md']!;
    expect(publish).toContain('https://create.roblox.com/docs/production/publishing/publish-experiences-and-places');
    expect(publish).toContain('https://create.roblox.com/docs/production/promotion/experience-guidelines');

    const memory = seed['10-playbook/08-mobile/R-08.01-two-gb-phone-memory.md']!;
    expect(memory).toContain('700-800 MB');
    expect(memory).toContain('1.1-1.3 GB');
    expect(memory).toContain('practitioner');

    const studioLoop = seed['10-playbook/13-building-it-right/R-13.03-studio-mcp-safety-loop.md']!;
    expect(studioLoop).toContain('studio_verified: no');
    expect(studioLoop).toContain('list_roblox_studios');
    expect(studioLoop).toContain('studio_id');
    expect(studioLoop).toContain('NightportMarker');
    expect(studioLoop).toContain('GameId');
    expect(studioLoop).toContain('ambiguity or mismatch');
    expect(studioLoop).toContain('closes, reopens, or reconnects');
    expect(studioLoop).toContain('local-first checkpoint');
    expect(studioLoop).toContain('live Studio test evidence');
    expect(studioLoop).not.toContain('NightportMarker` or confirmed');

    const chapter13Moc = seed['10-playbook/13-building-it-right/_13-building-it-right-moc.md']!;
    expect(chapter13Moc).toContain('list_roblox_studios');
    expect(chapter13Moc).toContain('studio_id');
    expect(chapter13Moc).toContain('GameId');

    const manifest = seed['00-ai-manifest.md']!;
    expect(manifest).toContain('list_roblox_studios');
    expect(manifest).toContain('studio_id');
    expect(manifest).toContain('NightportMarker');
    expect(manifest).toContain('GameId');
    expect(manifest).toContain('local-first checkpoints');
    expect(manifest).not.toMatch(/\b(Gemini|Claude|Codex)\b/i);

    // P-23 must align with P-14 on ReservedServerId rather than recommending retired ShouldReserveServer.
    const p23 = seed['20-patterns/P-23-memorystore-matchmaking-and-lobbies.md']!;
    expect(p23).toContain('ReservedServerId');
    expect(p23).toContain('studio_verified: no');

    // Every pattern card (25), gotcha card (50), and unverified blueprint B-10..B-14 stays explicitly labeled.
    for (const [rel, text] of Object.entries(seed)) {
      if (rel.startsWith('20-patterns/P-') || rel.startsWith('30-gotchas/G-')) {
        expect(text, rel).toContain('status: draft');
        expect(text, rel).toContain('studio_verified: no');
      }
      if (/^40-genres\/B-1[0-4]-/.test(rel)) {
        expect(text, rel).toContain('status: draft');
        expect(text, rel).toContain('studio_verified: no');
      }
    }
  });
});

describe('missing-only seeding, edit preservation and full Brain CardIndex validation', () => {
  let tmp: string;
  let db: DatabaseSync;
  let index: CardIndex;

  beforeEach(() => {
    tmp = mkdtempSync(path.join(os.tmpdir(), 'np-roblox-knowledge-'));
    db = openDatabase(':memory:');
  });

  afterEach(() => {
    index?.close();
    db.close();
    rmSync(tmp, { recursive: true, force: true });
  });

  it('seeds missing files only, preserves user edits, and skips private notes and media', () => {
    const repo = path.join(tmp, 'sample-game');
    mkdirSync(repo, { recursive: true });

    const first = seedRobloxKnowledgeVault(repo);
    expect(first.total).toBe(163); // 152 seed + 9 craft + .archive/README.md + docs/briefs/README.md
    expect(first.created).toHaveLength(163);
    expect(first.preserved).toHaveLength(0);
    expect(existsSync(path.join(repo, 'knowledge', 'human'))).toBe(false);
    expect(existsSync(path.join(repo, '00_Human_Rules'))).toBe(false);
    expect(existsSync(path.join(repo, VAULT_TEMPLATE_ROOT, '.archive', 'README.md'))).toBe(true);
    expect(existsSync(path.join(repo, CRAFT_DIR, '_index.md'))).toBe(true);
    expect(existsSync(path.join(repo, BRIEFS_DIR, 'README.md'))).toBe(true);

    // Edit three seeded files and delete two files to prove missing-only behavior.
    const editedManifest = path.join(repo, VAULT_TEMPLATE_ROOT, '00-ai-manifest.md');
    const editedCraft = path.join(repo, CRAFT_DIR, 'quality-bar.md');
    const editedBriefs = path.join(repo, BRIEFS_DIR, 'README.md');
    writeFileSync(editedManifest, '# Custom manifest edit\n', 'utf8');
    writeFileSync(editedCraft, '# Custom quality bar edit\n', 'utf8');
    writeFileSync(editedBriefs, '# Custom briefs edit\n', 'utf8');

    const removedCraft = path.join(repo, CRAFT_DIR, 'sound.md');
    const removedCoverage = path.join(repo, VAULT_TEMPLATE_ROOT, '01-system', 'coverage-map.md');
    rmSync(removedCraft);
    rmSync(removedCoverage);

    const second = seedRobloxKnowledgeVault(repo);
    expect(second.created.sort()).toEqual([
      `${VAULT_TEMPLATE_ROOT}/01-system/coverage-map.md`,
      `${CRAFT_DIR}/sound.md`,
    ]);
    expect(second.preserved).toHaveLength(161);
    expect(readFileSync(editedManifest, 'utf8')).toBe('# Custom manifest edit\n');
    expect(readFileSync(editedCraft, 'utf8')).toBe('# Custom quality bar edit\n');
    expect(readFileSync(editedBriefs, 'utf8')).toBe('# Custom briefs edit\n');
    expect(existsSync(removedCraft)).toBe(true);
    expect(existsSync(removedCoverage)).toBe(true);

    // Third run is a full no-op.
    const third = seedRobloxKnowledgeVault(repo);
    expect(third.created).toEqual([]);
    expect(third.preserved).toHaveLength(163);
  });

  it('preserves late-created regular files on EEXIST via wx and refuses non-regular targets', () => {
    const repo = path.join(tmp, 'concurrent-game');
    mkdirSync(repo, { recursive: true });
    const targetRel = `${VAULT_TEMPLATE_ROOT}/00-ai-manifest.md`;
    const concurrentText = '# Written concurrently right before wx create\n';

    const res = seedRobloxKnowledgeVault(repo, {
      onBeforeCreate(rel, destAbs) {
        if (rel === targetRel) writeFileSync(destAbs, concurrentText, 'utf8');
      },
    });
    expect(res.preserved).toEqual([targetRel]);
    expect(res.created).toHaveLength(162);
    expect(readFileSync(path.join(repo, ...targetRel.split('/')), 'utf8')).toBe(concurrentText);

    // If a directory occupies a file target on EEXIST, refuse instead of silently preserving it.
    const badRepo = path.join(tmp, 'non-regular-game');
    mkdirSync(badRepo, { recursive: true });
    const dirCollisionRel = `${CRAFT_DIR}/sound.md`;
    expect(() =>
      seedRobloxKnowledgeVault(badRepo, {
        onBeforeCreate(rel, destAbs) {
          if (rel === dirCollisionRel) mkdirSync(destAbs);
        },
      }),
    ).toThrow(/symlink or non-regular file/i);
  });

  it('rejects intra-repo and external symlink/junction ancestors so seeds cannot land in protected folders', () => {
    // Case 1: knowledge/agent/craft -> knowledge/human (intra-repo redirection to protected owner half).
    const repoHuman = path.join(tmp, 'redirect-human');
    const humanDir = path.join(repoHuman, 'knowledge', 'human');
    mkdirSync(humanDir, { recursive: true });
    mkdirSync(path.join(repoHuman, 'knowledge', 'agent'), { recursive: true });
    symlinkSync(humanDir, path.join(repoHuman, 'knowledge', 'agent', 'craft'), 'junction');
    expect(() => seedRobloxKnowledgeVault(repoHuman)).toThrow(/symlink or junction/i);
    expect(readdirSync(humanDir)).toEqual([]);

    // Case 2: knowledge/agent -> 00_Human_Rules (intra-repo redirection to protected human rules folder).
    const repoRules = path.join(tmp, 'redirect-human-rules');
    const rulesDir = path.join(repoRules, '00_Human_Rules');
    mkdirSync(rulesDir, { recursive: true });
    mkdirSync(path.join(repoRules, 'knowledge'), { recursive: true });
    symlinkSync(rulesDir, path.join(repoRules, 'knowledge', 'agent'), 'junction');
    expect(() => seedRobloxKnowledgeVault(repoRules)).toThrow(/symlink or junction/i);
    expect(readdirSync(rulesDir)).toEqual([]);

    // Case 3: knowledge/agent -> external folder outside repo.
    const repoExt = path.join(tmp, 'redirect-external');
    const outsideDir = path.join(tmp, 'outside-target');
    mkdirSync(outsideDir, { recursive: true });
    mkdirSync(path.join(repoExt, 'knowledge'), { recursive: true });
    symlinkSync(outsideDir, path.join(repoExt, 'knowledge', 'agent'), 'junction');
    expect(() => seedRobloxKnowledgeVault(repoExt)).toThrow(/symlink or junction/i);
    expect(readdirSync(outsideDir)).toEqual([]);
  });

  it('indexes the full seeded vault in CardIndex, verifies metadata, and resolves every card link except the template placeholder', () => {
    const repo = path.join(tmp, 'indexed-game');
    seedRobloxKnowledgeVault(repo);

    const vaultDir = path.join(repo, ...VAULT_TEMPLATE_ROOT.split('/'));
    const store = new Store(db);
    const project = store.addProject(vaultDir, 'Sample Roblox Game');
    const roots: CardRoot[] = [
      { scope: 'sample-roblox-game', name: 'Sample Roblox Game', projectId: project.id, dir: vaultDir },
    ];
    index = new CardIndex({ db, log, roots: () => roots, denied: () => false });

    const scan = index.scan();
    // 151 seed .md + 9 craft .md = 160 indexed cards (.archive/README.md skipped as dot folder,
    // 01-system/bases/stale-rules.base skipped as non-card).
    expect(scan.total).toBe(160);

    const listed = listCards(db, { scope: 'sample-roblox-game' }, NOW);
    expect(listed.total).toBe(160);
    expect(listed.cards.some((c) => c.path.endsWith('.base'))).toBe(false);
    expect(listed.cards.some((c) => c.path.startsWith('.archive/'))).toBe(false);

    // Exact type distribution across seed + generated craft notes.
    const byType = new Map<string, number>();
    for (const c of listed.cards) byType.set(c.type, (byType.get(c.type) ?? 0) + 1);
    expect(Object.fromEntries([...byType.entries()].sort())).toEqual({
      adr: 1,
      'blueprint-card': 14,
      'craft-card': 8,
      'gotcha-card': 50,
      manifest: 1,
      moc: 20,
      note: 4,
      'pattern-card': 25,
      'rule-card': 37,
    });

    // Zero false runtime verification claims across the entire seeded pack.
    const evidenceCounts = db
      .prepare(
        `SELECT
           SUM(CASE WHEN m.evidence = 'runtime' THEN 1 ELSE 0 END) AS runtime_ev,
           SUM(CASE WHEN m.evidence = 'source' THEN 1 ELSE 0 END) AS source_ev,
           SUM(CASE WHEN m.evidence = 'unverified' THEN 1 ELSE 0 END) AS unverified_ev,
           SUM(CASE WHEN c.status = 'draft' THEN 1 ELSE 0 END) AS drafts,
           SUM(CASE WHEN m.description <> '' THEN 1 ELSE 0 END) AS with_desc,
           SUM(CASE WHEN m.when_to_use <> '' THEN 1 ELSE 0 END) AS with_when
         FROM brain_cards c
         JOIN brain_card_meta m ON m.card_id = c.id
         WHERE c.scope = 'sample-roblox-game'`,
      )
      .get() as Record<string, number>;
    expect(evidenceCounts).toEqual({
      runtime_ev: 0,
      source_ev: 126, // 37 rule-card + 25 pattern-card + 50 gotcha-card + 9 sourced blueprints + 5 API craft cards
      unverified_ev: 5, // B-10..B-14 starting-hypothesis blueprints (studio_verified: no, no Sources section)
      drafts: 81, // 25 patterns + 50 gotchas + 1 rule-card template + 5 unverified blueprints B-10..B-14
      with_desc: 155, // 146 seed + 9 craft
      with_when: 155, // 146 seed + 9 craft
    });

    // Both previously-external craft/_index.md links now resolve to CRAFT-00, and all craft links resolve.
    expect(cardById(db, 'SYS-00', NOW)!.links.map((l) => l.id)).toContain('CRAFT-00');
    expect(cardById(db, 'SYS-01', NOW)!.links.map((l) => l.id)).toContain('CRAFT-00');
    expect(cardById(db, 'CRAFT-00', NOW)!.links).toHaveLength(8);
    expect(
      cardById(db, 'CRAFT-06', NOW)!
        .links.map((l) => l.id)
        .sort(),
    ).toEqual(['MOC-06', 'MOC-08']);

    // Across all 288 Markdown links in the 160-card vault, 287 resolve and ONLY the template placeholder is unmatched.
    const edges = db
      .prepare(
        `SELECT c.path AS source_path, e.target, e.target_id
         FROM brain_card_edges e
         JOIN brain_cards c ON c.id = e.source_id
         WHERE c.scope = 'sample-roblox-game'
         ORDER BY c.path, e.target`,
      )
      .all() as { source_path: string; target: string; target_id: string | null }[];
    const unresolved = edges.filter((e) => e.target_id === null);
    expect(edges).toHaveLength(288);
    expect(edges.length - unresolved.length).toBe(287);
    expect(unresolved.map((e) => `${e.source_path} -> ${e.target}`)).toEqual([
      '01-system/templates/rule-card.md -> _NN-chapter-moc.md',
    ]);

    // Retrieval works for seed cards and generated craft cards alike.
    expect(brainSearchTool(db, { query: 'boss entrance', project: 'sample-roblox-game' }, NOW)).toContain(
      '[[CRAFT-04]]',
    );
    expect(brainSearchTool(db, { query: 'new thread', project: 'sample-roblox-game' }, NOW)).toContain('[[G-001]]');
    expect(brainGetIndexTool(db, { project: 'sample-roblox-game' }, NOW)).toContain('By type:');
  });
});
