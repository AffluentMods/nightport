import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { CARD_META_VERSION, CardIndex, type CardRoot } from '../../electron/cards/index';
import {
  CARD_TYPES,
  PLAYBOOKS,
  compileIndex,
  evidenceLabel,
  hashOf,
  isCardLinkTarget,
  parseCard,
} from '../../electron/cards/model';
import {
  brainGetIndexTool,
  brainReadCardsTool,
  brainSearchTool,
  cardById,
  listCards,
} from '../../electron/cards/queries';
import { saveCardFile } from '../../electron/cards/write';
import type { Logger } from '../../electron/log';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import { LinkResolver, linkRefs, linkTargets, resolveRelativePath } from '../../electron/vault/links';

const NOW = new Date(2026, 11, 28);
const FAKE_TOKEN = ['ghp', 'abcdefghijklmnopqrstuvwxyz0123456789'].join('_');
const log = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
} as unknown as Logger;

const md = (props: Record<string, string | number | string[]>, body: string) => {
  const lines = Object.entries(props).flatMap(([k, v]) =>
    Array.isArray(v) ? [`${k}:`, ...v.map((item) => `  - ${item}`)] : [`${k}: ${v}`],
  );
  return `---\n${lines.join('\n')}\n---\n${body}\n`;
};

const put = (root: string, rel: string, text: string) => {
  const abs = path.join(root, ...rel.split('/'));
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, text, 'utf8');
};

const walkFiles = (dir: string, rel = ''): string[] =>
  readdirSync(dir).flatMap((name) => {
    if (name.startsWith('.')) return [];
    const child = rel ? `${rel}/${name}` : name;
    return statSync(path.join(dir, name)).isDirectory() ? walkFiles(path.join(dir, name), child) : [child];
  });

describe('vault link extraction and relative path resolution', () => {
  it('reuses shared link extraction while optionally excluding embeds and distinguishing link kinds', () => {
    const body = [
      'See [[alpha-rule|Alpha]] and ![[diagram.png]].',
      'Read [Chapter](_01-intro-moc.md#goals) and [Spaces](<notes/my guide.md>) and [Encoded](notes/my%20note.md "Title").',
      "Also [Single](other.md 'Note') and ![shot](shot.png) and [Web](https://example.com/docs) and [Local](#top).",
      '```md',
      '[Ignored](fake.md) [[fake]]',
      '```',
      '`[Inline](inline.md)` <!-- [Comment](comment.md) -->',
    ].join('\n');
    const props = { related: '[[prop-link]]' };

    expect(linkTargets(props, body)).toEqual([
      'alpha-rule',
      'diagram.png',
      '_01-intro-moc.md#goals',
      'notes/my guide.md',
      'notes/my note.md',
      'other.md',
      'shot.png',
      '#top',
      'prop-link',
    ]);
    expect(linkTargets(props, body, { embeds: false })).toEqual([
      'alpha-rule',
      '_01-intro-moc.md#goals',
      'notes/my guide.md',
      'notes/my note.md',
      'other.md',
      '#top',
      'prop-link',
    ]);
    expect(linkRefs(props, body, { embeds: false })).toEqual([
      { target: 'alpha-rule', kind: 'wikilink', embed: false },
      { target: '_01-intro-moc.md#goals', kind: 'markdown', embed: false },
      { target: 'notes/my guide.md', kind: 'markdown', embed: false },
      { target: 'notes/my note.md', kind: 'markdown', embed: false },
      { target: 'other.md', kind: 'markdown', embed: false },
      { target: '#top', kind: 'markdown', embed: false },
      { target: 'prop-link', kind: 'property', embed: false },
    ]);
  });

  it('resolves folder-relative paths and refuses escapes above the vault root', () => {
    expect(resolveRelativePath('10-playbook/01-intro/R-01.01.md', '_01-intro-moc.md')).toBe(
      '10-playbook/01-intro/_01-intro-moc.md',
    );
    expect(resolveRelativePath('00-inbox/README.md', 'raw/README.md')).toBe('00-inbox/raw/README.md');
    expect(resolveRelativePath('01-system/coverage-map.md', '../craft/_index.md')).toBe('craft/_index.md');
    expect(resolveRelativePath('00-ai-manifest.md', '../escape.md')).toBeNull();
    expect(resolveRelativePath('a/b.md', '../../escape.md')).toBeNull();
    expect(resolveRelativePath('a/b.md', '#heading')).toBeNull();
    expect(resolveRelativePath('a/b.md', '.')).toBeNull();
    expect(resolveRelativePath('a/b/c.md', '..')).toBeNull();
    expect(resolveRelativePath('a/b.md', './sub/')).toBeNull();

    const r = new LinkResolver(['README.md', '00-inbox/README.md', '00-inbox/raw/README.md', '50-decisions/README.md']);
    // Obsidian default mode keeps root preference for bare wikilinks.
    expect(r.resolve('README', '00-inbox/note.md')).toBe('README.md');
    // Relative Markdown mode prefers same folder first and never mis-resolves explicit relative misses.
    expect(r.resolve('README.md', '00-inbox/note.md', { preferRelative: true })).toBe('00-inbox/README.md');
    expect(r.resolve('raw/README.md', '00-inbox/README.md', { preferRelative: true })).toBe('00-inbox/raw/README.md');
    expect(r.resolve('../50-decisions/README.md', '00-inbox/note.md', { preferRelative: true })).toBe(
      '50-decisions/README.md',
    );
    expect(r.resolve('./missing.md', '00-inbox/note.md', { preferRelative: true })).toBeNull();
    expect(r.resolve('../../README.md', '00-inbox/note.md', { preferRelative: true })).toBeNull();
  });

  it('distinguishes card targets from non-card assets without rejecting dotted card ids', () => {
    expect(isCardLinkTarget('R-01.01')).toBe(true);
    expect(isCardLinkTarget('R-01.01-loading.md')).toBe(true);
    expect(isCardLinkTarget('../craft/_index.md')).toBe(true);
    expect(isCardLinkTarget('alpha-economy')).toBe(true);
    expect(isCardLinkTarget('01-system/bases/stale-rules.base')).toBe(false);
    expect(isCardLinkTarget('assets/hero.png')).toBe(false);
    expect(isCardLinkTarget('scripts/check.ts')).toBe(false);
  });
});

describe('universal typed cards and metadata parsing', () => {
  it('recognizes all universal knowledge card types and preserves invalid-type fallback', () => {
    for (const type of CARD_TYPES) {
      const parsed = parseCard(md({ id: `id-${type}`, type, status: 'active' }, `# Card ${type}`), type);
      expect(parsed.type).toBe(type);
    }
    expect(parseCard(md({ type: 'unknown-kind' }, '# Plain'), 'plain').type).toBe('note');
  });

  it('parses description, when_to_use, draft status, and conservative source vs runtime evidence', () => {
    const draftPattern = parseCard(
      md(
        {
          id: 'P-01',
          type: 'pattern-card',
          domain: 'architecture',
          status: 'draft',
          last_verified: '2026-12-13',
          review_cycle_days: 180,
          description: "'Single entry bootstrap for deterministic module order.'",
          when_to_use: "'Starting a new project or untangling race conditions.'",
          studio_verified: 'no',
        },
        '# Single entry bootstrap\n\nBody text.\n\n## Sources\n\n- Official docs: https://example.com/bootstrap\n',
      ),
      'P-01',
    );
    expect(draftPattern).toMatchObject({
      ownId: 'P-01',
      type: 'pattern-card',
      status: 'draft',
      description: 'Single entry bootstrap for deterministic module order.',
      whenToUse: 'Starting a new project or untangling race conditions.',
      evidence: 'source',
      runtimeVerified: false,
    });
    expect(draftPattern.summary).toContain('Single entry bootstrap for deterministic module order.');
    expect(draftPattern.summary).toContain('When to use: Starting a new project or untangling race conditions.');

    const runtimeVerified = parseCard(
      md(
        {
          id: 'R-09',
          type: 'rule-card',
          status: 'active',
          runtime_verified: 'yes',
          description: "'Measured on target device.'",
        },
        '# Frame budget\n\nMeasured in a live build.\n',
      ),
      'R-09',
    );
    expect(runtimeVerified.evidence).toBe('runtime');
    expect(runtimeVerified.runtimeVerified).toBe(true);
    expect(evidenceLabel(runtimeVerified.evidence)).toBe('runtime-verified');

    // Conflicting flags stay conservative: explicit *_verified: no never claims runtime.
    const conflicting = parseCard(
      md(
        {
          id: 'G-01',
          type: 'gotcha-card',
          status: 'draft',
          evidence: 'runtime',
          studio_verified: 'no',
        },
        '# Trap without sources\n\nStill unverified.\n',
      ),
      'G-01',
    );
    expect(conflicting.evidence).toBe('unverified');
    expect(conflicting.runtimeVerified).toBe(false);

    // Explicit summary keeps precedence over description.
    const explicitSummary = parseCard(
      md({ summary: "'Custom summary.'", description: "'Other description.'" }, '# Note'),
      'note',
    );
    expect(explicitSummary.summary).toBe('Custom summary.');
    expect(explicitSummary.description).toBe('Other description.');
  });

  it('surfaces draft and evidence counts in compileIndex without altering plain cards', () => {
    const plain = compileIndex('Plain', [
      { id: 'a', title: 'Alpha', type: 'rule-card', domain: 'core', status: 'active', summary: 'One.', stale: false },
    ]);
    expect(plain.l0).not.toContain('draft');
    expect(plain.l0).not.toContain('Evidence:');
    expect(plain.l1).toContain('- [[a]] Alpha | rule-card, active | One.');

    const rich = compileIndex('Studio', [
      {
        id: 'P-01',
        title: 'Bootstrap',
        type: 'pattern-card',
        domain: 'architecture',
        status: 'draft',
        summary: 'Single entry.',
        stale: false,
        evidence: 'source',
      },
      {
        id: 'R-01',
        title: 'Live frame budget',
        type: 'rule-card',
        domain: 'perf',
        status: 'active',
        summary: 'Under 11ms.',
        stale: false,
        evidence: 'runtime',
      },
    ]);
    expect(rich.l0).toContain('By type: pattern-card 1, rule-card 1.');
    expect(rich.l0).toContain('1 draft: verify before treating as settled.');
    expect(rich.l0).toContain('Evidence: 1 runtime-verified, 1 source-only.');
    expect(rich.l1).toContain('[[P-01]] Bootstrap | pattern-card, draft, source-only');
    expect(rich.l1).toContain('[[R-01]] Live frame budget | rule-card, active, runtime-verified');
  });
});

describe('CardIndex typed retrieval, relative Markdown links, duplicate filenames and isolation', () => {
  let tmp: string;
  let db: DatabaseSync;
  let roots: CardRoot[];
  let index: CardIndex;
  const denied = (abs: string) => /secret/i.test(abs);

  beforeEach(() => {
    tmp = mkdtempSync(path.join(os.tmpdir(), 'np-card-knowledge-'));
    db = openDatabase(':memory:');
    const store = new Store(db);
    const vault = path.join(tmp, 'vault');
    const projA = path.join(tmp, 'proj-a');
    const projB = path.join(tmp, 'proj-b');
    const nonGame = path.join(tmp, 'web-app');
    for (const d of [vault, projA, projB, nonGame]) mkdirSync(d);
    const a = store.addProject(projA, 'Project A');
    const b = store.addProject(projB, 'Project B');
    const w = store.addProject(nonGame, 'Web App');
    roots = [
      { scope: PLAYBOOKS, name: 'Playbooks', projectId: null, dir: vault },
      { scope: 'project-a', name: 'Project A', projectId: a.id, dir: projA },
      { scope: 'project-b', name: 'Project B', projectId: b.id, dir: projB },
      { scope: 'web-app', name: 'Web App', projectId: w.id, dir: nonGame },
    ];
    index = new CardIndex({ db, log, roots: () => roots, denied });
  });

  afterEach(() => {
    index.close();
    db.close();
    rmSync(tmp, { recursive: true, force: true });
  });

  it('indexes typed metadata, redacts secrets in metadata, retrieves via when_to_use, and preserves props on save', () => {
    const dir = roots[1]!.dir;
    put(
      dir,
      '00-ai-manifest.md',
      md(
        {
          id: 'SYS-00',
          type: 'manifest',
          domain: 'system',
          status: 'active',
          last_verified: '2026-12-13',
          review_cycle_days: 90,
          description: "'Vault entry point and reading order.'",
          when_to_use: "'Start of every task before opening any other card.'",
        },
        '# Read this first\n\nStart at [craft/_index.md](craft/_index.md) or [Chapter 01](10-playbook/01-intro/_01-intro-moc.md).\n',
      ),
    );
    put(
      dir,
      '10-playbook/01-intro/_01-intro-moc.md',
      md(
        {
          id: 'MOC-01',
          type: 'moc',
          domain: 'intro',
          status: 'active',
          last_verified: '2026-12-13',
          review_cycle_days: 90,
          description: "'First-session loading rules.'",
          when_to_use: "'Onboarding or loading screens.'",
        },
        '# 01 Intro\n\n- [R-01.01](R-01.01-loading.md)\n\nBack to [manifest](../../00-ai-manifest.md).\n',
      ),
    );
    put(
      dir,
      '10-playbook/01-intro/R-01.01-loading.md',
      md(
        {
          id: 'R-01.01',
          type: 'rule-card',
          domain: 'intro',
          status: 'active',
          last_verified: '2026-12-12',
          review_cycle_days: 90,
          description: "'Preload only immediately visible assets.'",
          when_to_use: "'Changing the join flow or splash screen.'",
        },
        '# R-01.01 Loading\n\nKeep startup fast.\n\n## Sources\n\n- Engine docs: https://example.com/loading\n\nBack to [chapter](_01-intro-moc.md).\n',
      ),
    );
    put(
      dir,
      '30-gotchas/G-001-timers.md',
      md(
        {
          id: 'G-001',
          type: 'gotcha-card',
          domain: 'scripting',
          status: 'draft',
          last_verified: '2026-12-13',
          review_cycle_days: 180,
          description: "'Use the modern scheduler instead of legacy sleeps.'",
          when_to_use: "'Any debounce loop or new coroutine.'",
          studio_verified: 'no',
          tags: ['gotcha/core'],
        },
        '# G-001 Timers\n\nPrefer structured timers.\n\n## Sources\n\n- Scheduler docs: https://example.com/scheduler\n',
      ),
    );
    put(
      dir,
      '30-gotchas/G-002-runtime.md',
      md(
        {
          id: 'G-002',
          type: 'gotcha-card',
          domain: 'scripting',
          status: 'active',
          last_verified: '2026-12-20',
          review_cycle_days: 180,
          description: `'Avoid secret ${FAKE_TOKEN} in fixtures.'`,
          when_to_use: `'Checking token ${FAKE_TOKEN} hygiene on hardware.'`,
          runtime_verified: 'yes',
        },
        '# G-002 Runtime check\n\nVerified on device.\n',
      ),
    );
    // Non-card file must not be indexed as a card.
    put(dir, '01-system/bases/stale-rules.base', 'views:\n  - type: table\n');

    const scan = index.scan();
    expect(scan.total).toBe(5);

    // Search matches phrases present ONLY in when_to_use (not in title, description, or body).
    const hitGotcha = brainSearchTool(db, { query: 'coroutine', project: 'project-a' }, NOW);
    expect(hitGotcha).toContain('[[G-001]]');
    expect(hitGotcha).toContain('gotcha-card, scripting, draft, source-only');

    const hitRule = brainSearchTool(db, { query: 'splash screen', project: 'project-a' }, NOW);
    expect(hitRule).toContain('[[R-01.01]]');
    expect(hitRule).toContain('rule-card, intro, active, source-only');

    // brain_get_index shows typed counts, drafts and source vs runtime evidence.
    const idx = brainGetIndexTool(db, { project: 'project-a' }, NOW);
    expect(idx).toContain('By type: gotcha-card 2, manifest 1, moc 1, rule-card 1.');
    expect(idx).toContain('1 draft: verify before treating as settled.');
    expect(idx).toContain('Evidence: 1 runtime-verified, 2 source-only.');

    // brain_read_cards surfaces when_to_use, draft warning, and source vs runtime evidence.
    const read = brainReadCardsTool(db, { ids: ['G-001', 'G-002'] }, NOW);
    expect(read).toContain('When to use: Any debounce loop or new coroutine.');
    expect(read).toContain('Status: draft (verify before treating as settled).');
    expect(read).toContain('Evidence: source-only (not runtime-verified).');
    expect(read).toContain('Evidence: runtime-verified.');

    // Secrets in description and when_to_use are redacted everywhere.
    const g2 = cardById(db, 'G-002', NOW)!;
    expect(g2.description).toContain('[REDACTED]');
    expect(g2.description).not.toContain(FAKE_TOKEN);
    expect(g2.whenToUse).toContain('[REDACTED]');
    expect(g2.whenToUse).not.toContain(FAKE_TOKEN);
    expect(g2.card.summary).not.toContain(FAKE_TOKEN);

    // Relative Markdown links resolved cleanly, while generated craft/_index.md remains unresolved.
    expect(cardById(db, 'SYS-00', NOW)!.links.map((l) => l.id)).toEqual(['MOC-01']);
    expect(
      cardById(db, 'MOC-01', NOW)!
        .links.map((l) => l.id)
        .sort(),
    ).toEqual(['R-01.01', 'SYS-00']);
    expect(cardById(db, 'R-01.01', NOW)!.links.map((l) => l.id)).toEqual(['MOC-01']);
    const unresolved = db
      .prepare('SELECT source_id, target, edge_type FROM brain_card_edges WHERE target_id IS NULL')
      .all();
    expect(unresolved).toEqual([{ source_id: 'SYS-00', target: 'craft/_index.md', edge_type: 'markdown' }]);

    // Saving properties preserves description, when_to_use, studio_verified, and tags.
    saveCardFile(
      { roots: () => roots, denied },
      { scope: 'project-a', path: '30-gotchas/G-001-timers.md' },
      {
        type: 'gotcha-card' as never,
        domain: 'scripting',
        status: 'active',
        lastVerified: '2026-12-28',
        reviewCycleDays: 180,
      },
    );
    const saved = readFileSync(path.join(dir, '30-gotchas', 'G-001-timers.md'), 'utf8');
    expect(saved).toContain('description:');
    expect(saved).toContain('when_to_use:');
    expect(saved).toContain('studio_verified: "no"');
    expect(saved).toContain('gotcha/core');
  });

  it('resolves duplicate filenames by folder and enforces strict scope isolation across mirrored projects', () => {
    for (const dir of [roots[1]!.dir, roots[2]!.dir]) {
      put(
        dir,
        '00-inbox/README.md',
        '# Inbox\n\nSee [raw](raw/README.md) and [decisions](../50-decisions/README.md).\n',
      );
      put(dir, '00-inbox/raw/README.md', '# Raw inbox\n\nUp to [inbox](../README.md).\n');
      put(
        dir,
        '50-decisions/README.md',
        '# Decisions\n\nSee [self](./README.md), [archive](../90-archive/README.md), [escape](../../escape.md).\n',
      );
      put(dir, '90-archive/README.md', '# Archive\n\nBack to [inbox](../00-inbox/README.md).\n');
      put(dir, 'isolated/orphan.md', '# Orphan\n\n[Broken sibling](README.md) and [Generated](craft/_index.md).\n');
      // Same explicit frontmatter id in both projects to verify relative Markdown links never cross projects.
      put(
        dir,
        '10-playbook/01-intro/_01-intro-moc.md',
        md({ id: 'MOC-01', type: 'moc', status: 'active' }, '# Intro\n\n- [Rule](R-01.01-rule.md)\n'),
      );
      put(
        dir,
        '10-playbook/01-intro/R-01.01-rule.md',
        md({ id: 'R-01.01', type: 'rule-card', status: 'active' }, '# Rule\n\nBack to [moc](_01-intro-moc.md).\n'),
      );
    }
    // Give project-a a craft/_index.md; project-b does NOT have one and must not cross-link to project-a's.
    put(roots[1]!.dir, 'craft/_index.md', md({ type: 'moc', status: 'active' }, '# Craft A\n'));

    index.scan();

    // All 4 duplicate README.md files in project-a resolve to their exact folder-relative targets.
    expect(
      cardById(db, 'project-a/00-inbox/README', NOW)!
        .links.map((l) => l.id)
        .sort(),
    ).toEqual(['project-a/00-inbox/raw/README', 'project-a/50-decisions/README']);
    expect(cardById(db, 'project-a/00-inbox/raw/README', NOW)!.links.map((l) => l.id)).toEqual([
      'project-a/00-inbox/README',
    ]);
    expect(cardById(db, 'project-a/50-decisions/README', NOW)!.links.map((l) => l.id)).toEqual([
      'project-a/90-archive/README',
    ]);
    expect(cardById(db, 'project-a/90-archive/README', NOW)!.links.map((l) => l.id)).toEqual([
      'project-a/00-inbox/README',
    ]);

    // A missing relative README.md in isolated/ does not mis-resolve to another folder's README.md.
    expect(cardById(db, 'project-a/isolated/orphan', NOW)!.links.map((l) => l.id)).toEqual(['project-a/craft/_index']);
    expect(cardById(db, 'project-b/isolated/orphan', NOW)!.links).toEqual([]);

    // Project B's relative Markdown links stay 100% inside project-b despite duplicate IDs in project-a.
    const projBMoc = cardById(db, 'project-b/10-playbook/01-intro/_01-intro-moc', NOW)!;
    const projBRule = cardById(db, 'project-b/10-playbook/01-intro/R-01.01-rule', NOW)!;
    expect(projBMoc.links.map((l) => l.id)).toEqual(['project-b/10-playbook/01-intro/R-01.01-rule']);
    expect(projBRule.links.map((l) => l.id)).toEqual(['project-b/10-playbook/01-intro/_01-intro-moc']);

    const crossMarkdown = db
      .prepare(
        `SELECT e.source_id, e.target_id FROM brain_card_edges e
         JOIN brain_cards s ON s.id = e.source_id
         JOIN brain_cards t ON t.id = e.target_id
         WHERE e.edge_type = 'markdown' AND lower(s.scope) <> lower(t.scope)`,
      )
      .all();
    expect(crossMarkdown).toEqual([]);
  });

  it('keeps non-Roblox wikilink, playbook, bridge, deduplication and clean rebuild behavior intact', async () => {
    const vault = roots[0]!.dir;
    const web = roots[3]!.dir;
    const other = roots[1]!.dir;

    put(
      vault,
      '30-Playbooks/auth.md',
      md(
        { id: 'pb-auth', type: 'sop', domain: 'security', status: 'active' },
        '# Auth SOP\n\nUse short-lived tokens.\n',
      ),
    );
    put(
      other,
      'docs/billing.md',
      md(
        { id: 'proj-billing', type: 'adr', domain: 'billing', status: 'active' },
        '# Billing ADR\n\nStripe webhooks.\n',
      ),
    );
    put(
      web,
      'docs/api.md',
      md(
        { id: 'web-api', type: 'rule-card', domain: 'backend', status: 'active' },
        '# API rules\n\nSee [[pb-auth]], [[proj-billing]], [[routes]], [Routes](routes.md), and [Dup](./routes.md).\n',
      ),
    );
    put(web, 'docs/routes.md', md({ type: 'note', domain: 'backend', status: 'active' }, '# Routes\n\nREST routes.\n'));

    index.scan();

    const api = cardById(db, 'web-api', NOW)!;
    // Duplicate links (wikilink + markdown + ./markdown) to routes.md deduplicate in CardDetail.links.
    expect(api.links.map((l) => l.id).sort()).toEqual(['pb-auth', 'proj-billing', 'web-app/docs/routes']);
    expect(cardById(db, 'web-app/docs/routes', NOW)!.backlinks.map((l) => l.id)).toEqual(['web-api']);

    const edges = db
      .prepare('SELECT target, target_id, edge_type FROM brain_card_edges WHERE source_id = ? ORDER BY target')
      .all('web-api');
    expect(edges).toEqual([
      { target: './routes.md', target_id: 'web-app/docs/routes', edge_type: 'markdown' },
      { target: 'pb-auth', target_id: 'pb-auth', edge_type: 'wikilink' },
      { target: 'proj-billing', target_id: 'proj-billing', edge_type: 'bridge' },
      { target: 'routes', target_id: 'web-app/docs/routes', edge_type: 'wikilink' },
      { target: 'routes.md', target_id: 'web-app/docs/routes', edge_type: 'markdown' },
    ]);

    // Scope firewall stays intact for non-Roblox projects.
    expect(brainSearchTool(db, { query: 'webhooks', project: 'web-app' }, NOW)).toContain('No card matches');
    expect(brainSearchTool(db, { query: 'webhooks', project: 'web-app', include_bridges: true }, NOW)).toContain(
      '[[proj-billing]]',
    );

    // Rebuild keeps counts and metadata intact.
    const before = listCards(db, {}, NOW).cards.map((c) => `${c.id}:${c.type}`);
    await index.rebuild();
    expect(listCards(db, {}, NOW).cards.map((c) => `${c.id}:${c.type}`)).toEqual(before);
  });

  it('reads gracefully when brain_card_meta has not been created yet', () => {
    // Fresh DB with a direct insert and no CardIndex.scan() call.
    const fresh = openDatabase(':memory:');
    try {
      fresh.exec(`INSERT INTO brain_cards
        (id, scope, project_id, path, title, type, domain, status, summary, content_hash, mtime_ms, size, text)
        VALUES ('pb-legacy', 'playbooks', NULL, 'legacy.md', 'Legacy', 'note', '', 'active', 'Old note', 'h', 1, 8, 'Body')`);
      const detail = cardById(fresh, 'pb-legacy', NOW)!;
      expect(detail.description).toBe('');
      expect(detail.whenToUse).toBe('');
      expect(detail.evidence).toBe('');
      expect(brainGetIndexTool(fresh, { project: 'playbooks' }, NOW)).toContain('[[pb-legacy]] Legacy');
    } finally {
      fresh.close();
    }
  });

  it('automatically refreshes pre-upgrade cached cards once without edits, rebuild, or dropping unavailable scopes', async () => {
    const dbFile = path.join(tmp, 'upgrade-cache.db');
    const dir = roots[1]!.dir;
    const files: Record<string, string> = {
      '30-gotchas/G-001-timers.md': md(
        {
          id: 'G-001',
          type: 'gotcha-card',
          domain: 'scripting',
          status: 'draft',
          last_verified: '2026-12-13',
          review_cycle_days: 180,
          description: "'Prefer the task scheduler over legacy waits.'",
          when_to_use: "'Any debounce loop or coroutine timer.'",
          studio_verified: 'no',
        },
        '# G-001 Timers\n\nSee [[legacy-note]] and [Intro](../10-playbook/01-intro/_01-intro-moc.md).\n\n## Sources\n\n- Scheduler docs: https://example.com/scheduler\n',
      ),
      '10-playbook/01-intro/_01-intro-moc.md': md(
        {
          id: 'MOC-01',
          type: 'moc',
          domain: 'intro',
          status: 'active',
          description: "'Intro chapter map.'",
          when_to_use: "'Starting onboarding work.'",
        },
        '# 01 Intro\n\n- [Timers](../../30-gotchas/G-001-timers.md)\n',
      ),
      'notes/legacy-note.md': md(
        { id: 'legacy-note', type: 'note', status: 'active' },
        '# Legacy note\n\nStill linked.\n',
      ),
      'notes/plain.md': '# Plain note\n\nNo frontmatter properties at all.\n',
    };
    for (const [rel, content] of Object.entries(files)) put(dir, rel, content);

    const diskDb = openDatabase(dbFile);
    try {
      const store = new Store(diskDb);
      const p = store.addProject(dir, 'Project A');
      const scopeRoot: CardRoot = { scope: 'project-a', name: 'Project A', projectId: p.id, dir };

      // Seed SQLite exactly as a pre-upgrade version left it: matching mtime_ms, size, content_hash,
      // old downgraded type ('note'), old summary without description/when_to_use, only the wikilink
      // edge, no brain_card_meta table, plus a cached card for an unavailable offline scope.
      const insert = diskDb.prepare(
        `INSERT INTO brain_cards
         (id, scope, project_id, path, title, type, domain, status, last_verified, review_cycle_days, cover, summary, content_hash, mtime_ms, size, text)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?, ?, ?)`,
      );
      const seedCached = (rel: string, id: string, title: string, oldSummary: string) => {
        const abs = path.join(dir, ...rel.split('/'));
        const st = lstatSync(abs);
        const raw = files[rel]!;
        insert.run(
          id,
          'project-a',
          p.id,
          rel,
          title,
          'note',
          '',
          'active',
          oldSummary,
          hashOf(raw),
          Math.round(st.mtimeMs),
          st.size,
          raw,
        );
      };
      seedCached('30-gotchas/G-001-timers.md', 'G-001', 'G-001 Timers', 'Old fallback summary.');
      seedCached('10-playbook/01-intro/_01-intro-moc.md', 'MOC-01', '01 Intro', 'Old moc summary.');
      seedCached('notes/legacy-note.md', 'legacy-note', 'Legacy note', 'Still linked.');
      seedCached('notes/plain.md', 'project-a/notes/plain', 'Plain note', 'No frontmatter properties at all.');
      diskDb
        .prepare(
          "INSERT INTO brain_card_edges (source_id, target, target_id, edge_type) VALUES ('G-001', 'legacy-note', 'legacy-note', 'wikilink')",
        )
        .run();
      insert.run(
        'offline-card',
        'offline-proj',
        null,
        'docs/offline.md',
        'Offline card',
        'note',
        '',
        'active',
        'Kept.',
        'h-off',
        1,
        5,
        'Kept.',
      );

      // Normal scan (targeted scope, no edits to files, no rebuild()) refreshes all 4 pre-upgrade rows once.
      const firstIdx = new CardIndex({ db: diskDb, log, roots: () => [scopeRoot], denied });
      const first = firstIdx.scan(new Map([['project-a', null]]));
      expect(first).toMatchObject({ added: 0, changed: 4, removed: 0, total: 5 });

      // Typed metadata, draft, evidence, and when_to_use search are now populated.
      const g1 = cardById(diskDb, 'G-001', NOW)!;
      expect(g1.card).toMatchObject({ type: 'gotcha-card', status: 'draft', domain: 'scripting' });
      expect(g1.description).toBe('Prefer the task scheduler over legacy waits.');
      expect(g1.whenToUse).toBe('Any debounce loop or coroutine timer.');
      expect(g1.evidence).toBe('source');
      expect(cardById(diskDb, 'MOC-01', NOW)!.card.type).toBe('moc');
      expect(brainSearchTool(diskDb, { query: 'coroutine timer', project: 'project-a' }, NOW)).toContain('[[G-001]]');

      // Existing wikilink is preserved AND relative Markdown links/backlinks are now resolved.
      expect(g1.links.map((l) => l.id).sort()).toEqual(['MOC-01', 'legacy-note']);
      expect(cardById(diskDb, 'MOC-01', NOW)!.links.map((l) => l.id)).toEqual(['G-001']);
      expect(cardById(diskDb, 'MOC-01', NOW)!.backlinks.map((l) => l.id)).toEqual(['G-001']);
      expect(cardById(diskDb, 'legacy-note', NOW)!.backlinks.map((l) => l.id)).toEqual(['G-001']);
      const g1Edges = diskDb
        .prepare('SELECT target, target_id, edge_type FROM brain_card_edges WHERE source_id = ? ORDER BY target')
        .all('G-001');
      expect(g1Edges).toEqual([
        { target: '../10-playbook/01-intro/_01-intro-moc.md', target_id: 'MOC-01', edge_type: 'markdown' },
        { target: 'legacy-note', target_id: 'legacy-note', edge_type: 'wikilink' },
      ]);

      // Unavailable offline scope was NOT discarded.
      expect(cardById(diskDb, 'offline-card', NOW)).not.toBeNull();

      // Immediate second scan skips all unchanged files, including plain notes.
      expect(firstIdx.scan(new Map([['project-a', null]]))).toMatchObject({ added: 0, changed: 0, removed: 0 });
      firstIdx.close();
    } finally {
      diskDb.close();
    }

    // Reopen the SQLite file with a brand-new CardIndex: unchanged cards (including plain notes) stay skipped.
    const reopenedDb = openDatabase(dbFile);
    try {
      const store = new Store(reopenedDb);
      const p = store.listProjects().find((x) => x.name === 'Project A')!;
      const scopeRoot: CardRoot = { scope: 'project-a', name: 'Project A', projectId: p.id, dir };
      const secondIdx = new CardIndex({ db: reopenedDb, log, roots: () => [scopeRoot], denied });
      const versions = reopenedDb
        .prepare('SELECT card_id, meta_version FROM brain_card_meta ORDER BY card_id')
        .all() as { card_id: string; meta_version: number }[];
      expect(versions).toEqual([
        { card_id: 'G-001', meta_version: CARD_META_VERSION },
        { card_id: 'legacy-note', meta_version: CARD_META_VERSION },
        { card_id: 'MOC-01', meta_version: CARD_META_VERSION },
        { card_id: 'project-a/notes/plain', meta_version: CARD_META_VERSION },
      ]);
      expect(secondIdx.scan(new Map([['project-a', null]]))).toMatchObject({ added: 0, changed: 0, removed: 0 });
      // Verify async scanSlowly after reopen also skips reading unchanged files (including plain notes).
      const lookedRaw: string[] = [];
      const inner = secondIdx as unknown as {
        lookAt(...a: unknown[]): Promise<{ raw?: string } | null>;
      };
      const origLookAt = inner.lookAt.bind(secondIdx);
      inner.lookAt = async (...a) => {
        const res = await origLookAt(...a);
        if (res?.raw !== undefined) lookedRaw.push(String(a[1]));
        return res;
      };
      await secondIdx.scanSlowly(['project-a']);
      expect(lookedRaw).toEqual([]);
      secondIdx.close();
    } finally {
      reopenedDb.close();
    }
  });

  it('does not mark outdated rows complete on failed scan and refreshes via scanSlowly plus legacy meta tables', async () => {
    const dir = roots[1]!.dir;
    const rel = '20-patterns/P-01-boot.md';
    const raw = md(
      {
        id: 'P-01',
        type: 'pattern-card',
        domain: 'architecture',
        status: 'draft',
        description: "'Single entry bootstrap.'",
        when_to_use: "'Untangling startup races.'",
        studio_verified: 'no',
      },
      '# P-01 Boot\n\nSee [Plain](../notes/plain.md).\n\n## Sources\n\n- Docs: https://example.com/boot\n',
    );
    const plainRel = 'notes/plain.md';
    const plainRaw = '# Plain\n\nNothing special.\n';
    put(dir, rel, raw);
    put(dir, plainRel, plainRaw);

    // Seed pre-upgrade rows AND a legacy brain_card_meta table missing the meta_version column.
    const st1 = lstatSync(path.join(dir, ...rel.split('/')));
    const st2 = lstatSync(path.join(dir, ...plainRel.split('/')));
    db.prepare(
      `INSERT INTO brain_cards
       (id, scope, project_id, path, title, type, domain, status, summary, content_hash, mtime_ms, size, text)
       VALUES (?, 'project-a', ?, ?, ?, 'note', '', 'active', 'old', ?, ?, ?, ?)`,
    ).run('P-01', roots[1]!.projectId, rel, 'P-01 Boot', hashOf(raw), Math.round(st1.mtimeMs), st1.size, raw);
    db.prepare(
      `INSERT INTO brain_cards
       (id, scope, project_id, path, title, type, domain, status, summary, content_hash, mtime_ms, size, text)
       VALUES (?, 'project-a', ?, ?, ?, 'note', '', 'active', 'old', ?, ?, ?, ?)`,
    ).run(
      'project-a/notes/plain',
      roots[1]!.projectId,
      plainRel,
      'Plain',
      hashOf(plainRaw),
      Math.round(st2.mtimeMs),
      st2.size,
      plainRaw,
    );
    db.exec(`CREATE TABLE brain_card_meta (
      card_id TEXT PRIMARY KEY COLLATE NOCASE,
      description TEXT NOT NULL DEFAULT '',
      when_to_use TEXT NOT NULL DEFAULT '',
      evidence TEXT NOT NULL DEFAULT ''
    )`);
    db.prepare(
      "INSERT INTO brain_card_meta (card_id, description, when_to_use, evidence) VALUES ('P-01', '', '', '')",
    ).run();

    // Simulate a locked DB during scan: must fail without marking rows complete.
    const origExec = db.exec.bind(db);
    const lockSpy = vi.spyOn(db, 'exec').mockImplementation((sql: string) => {
      if (sql === 'BEGIN IMMEDIATE') throw new Error('database is locked');
      origExec(sql);
    });
    expect(() => index.scan(new Map([['project-a', null]]))).toThrow(/database is locked/);
    lockSpy.mockRestore();
    expect(cardById(db, 'P-01', NOW)!.card.type).toBe('note');

    // Now scanSlowly upgrades both cards once (adding meta_version column, resolving Markdown link, indexing when_to_use).
    await index.scanSlowly(['project-a']);
    const p1 = cardById(db, 'P-01', NOW)!;
    expect(p1.card).toMatchObject({ type: 'pattern-card', status: 'draft' });
    expect(p1.whenToUse).toBe('Untangling startup races.');
    expect(p1.evidence).toBe('source');
    expect(p1.links.map((l) => l.id)).toEqual(['project-a/notes/plain']);
    expect(brainSearchTool(db, { query: 'startup races', project: 'project-a' }, NOW)).toContain('[[P-01]]');

    // Next scan skips both unchanged files without rewriting them.
    const nextIdx = new CardIndex({ db, log, roots: () => roots, denied });
    try {
      expect(nextIdx.scan(new Map([['project-a', null]]))).toMatchObject({ added: 0, changed: 0, removed: 0 });
    } finally {
      nextIdx.close();
    }
  });
});

// Optional full seed-vault corpus verification: pass NIGHTPORT_SEED_VAULT_DIR to test all 152 seed files
// without embedding any developer-specific path in the repository.
const SEED_VAULT_DIR = process.env.NIGHTPORT_SEED_VAULT_DIR?.trim() || '';
const hasSeedVault = Boolean(SEED_VAULT_DIR && existsSync(SEED_VAULT_DIR));

describe.runIf(hasSeedVault)('full 152-file seed vault corpus coverage', () => {
  let db: DatabaseSync;
  let index: CardIndex;

  beforeEach(() => {
    db = openDatabase(':memory:');
    const store = new Store(db);
    const p1 = store.addProject(SEED_VAULT_DIR, 'Seed A');
    const p2 = store.addProject(`${SEED_VAULT_DIR}-mirror`, 'Seed B');
    const roots: CardRoot[] = [
      { scope: 'seed-a', name: 'Seed A', projectId: p1.id, dir: SEED_VAULT_DIR },
      { scope: 'seed-b', name: 'Seed B', projectId: p2.id, dir: SEED_VAULT_DIR },
    ];
    index = new CardIndex({ db, log, roots: () => roots, denied: () => false });
  });

  afterEach(() => {
    index.close();
    db.close();
  });

  it('indexes all 151 cards, skips the non-card .base file, verifies metadata and resolves 274/277 links with 3 known generated/template targets', () => {
    const allFiles = walkFiles(SEED_VAULT_DIR);
    const nonCards = allFiles.filter((f) => !/\.(md|markdown)$/i.test(f));
    const mdFiles = allFiles.filter((f) => /\.(md|markdown)$/i.test(f));
    expect(allFiles).toHaveLength(152);
    expect(nonCards).toEqual(['01-system/bases/stale-rules.base']);
    expect(mdFiles).toHaveLength(151);

    const scan = index.scan();
    // Both mirrored scopes index all 151 Markdown cards (302 total) and skip the .base non-card.
    expect(scan.total).toBe(302);

    const primary = listCards(db, { scope: 'seed-a' }, NOW);
    expect(primary.total).toBe(151);
    expect(primary.cards.some((c) => c.path.endsWith('.base'))).toBe(false);

    // All 4 duplicate README.md files are indexed under distinct path ids.
    const readmes = primary.cards
      .filter((c) => path.posix.basename(c.path) === 'README.md')
      .map((c) => c.id)
      .sort();
    expect(readmes).toEqual([
      'seed-a/00-inbox/README',
      'seed-a/00-inbox/raw/README',
      'seed-a/50-decisions/README',
      'seed-a/90-archive/README',
    ]);

    // Every typed seed card keeps its real type (only the 4 untyped README.md files are 'note').
    const byType = new Map<string, number>();
    for (const c of primary.cards) byType.set(c.type, (byType.get(c.type) ?? 0) + 1);
    expect(Object.fromEntries([...byType.entries()].sort())).toEqual({
      adr: 1,
      'blueprint-card': 14,
      'gotcha-card': 50,
      manifest: 1,
      moc: 19,
      note: 4,
      'pattern-card': 25,
      'rule-card': 37,
    });

    // Metadata counts: description (146), when_to_use (146), draft (76), source-only (121), runtime (0).
    const metaCounts = db
      .prepare(
        `SELECT
           SUM(CASE WHEN m.description <> '' THEN 1 ELSE 0 END) AS with_desc,
           SUM(CASE WHEN m.when_to_use <> '' THEN 1 ELSE 0 END) AS with_when,
           SUM(CASE WHEN c.status = 'draft' THEN 1 ELSE 0 END) AS drafts,
           SUM(CASE WHEN m.evidence = 'source' THEN 1 ELSE 0 END) AS source_ev,
           SUM(CASE WHEN m.evidence = 'runtime' THEN 1 ELSE 0 END) AS runtime_ev
         FROM brain_cards c
         JOIN brain_card_meta m ON m.card_id = c.id
         WHERE c.scope = 'seed-a'`,
      )
      .get() as Record<string, number>;
    expect(metaCounts).toEqual({
      with_desc: 146,
      with_when: 146,
      drafts: 76,
      source_ev: 121,
      runtime_ev: 0,
    });

    // when_to_use-only search terms find the exact cards in both primary and mirrored scopes.
    expect(brainSearchTool(db, { query: 'new thread', project: 'seed-a' }, NOW)).toContain('[[G-001]]');
    expect(brainSearchTool(db, { query: 'new thread', project: 'seed-b' }, NOW)).toContain(
      '[[seed-b/30-gotchas/G-001-wait-spawn-delay]]',
    );
    expect(brainSearchTool(db, { query: 'join flow', project: 'seed-a' }, NOW)).toContain('[[R-01.01]]');
    expect(brainSearchTool(db, { query: 'untangling', project: 'seed-a' }, NOW)).toContain('[[P-01]]');

    // Link coverage in seed-a: 277 Markdown links -> 274 resolved, 3 expected generated/template targets.
    const edges = db
      .prepare(
        `SELECT c.path AS source_path, e.target, e.target_id, e.edge_type, t.scope AS target_scope
         FROM brain_card_edges e
         JOIN brain_cards c ON c.id = e.source_id
         LEFT JOIN brain_cards t ON t.id = e.target_id
         WHERE c.scope = 'seed-a'
         ORDER BY c.path, e.target`,
      )
      .all() as {
      source_path: string;
      target: string;
      target_id: string | null;
      edge_type: string;
      target_scope: string | null;
    }[];
    const resolved = edges.filter((e) => e.target_id !== null);
    const unresolved = edges.filter((e) => e.target_id === null);
    expect(edges).toHaveLength(277);
    expect(resolved).toHaveLength(274);
    expect(resolved.every((e) => e.target_scope === 'seed-a')).toBe(true);
    expect(unresolved.map((e) => `${e.source_path} -> ${e.target}`)).toEqual([
      '00-ai-manifest.md -> craft/_index.md',
      '01-system/coverage-map.md -> ../craft/_index.md',
      '01-system/templates/rule-card.md -> _NN-chapter-moc.md',
    ]);

    // Mirror scope (seed-b) resolves all 274 of its links strictly inside seed-b (zero cross-scope leaks).
    const mirrorCross = db
      .prepare(
        `SELECT e.source_id, e.target_id
         FROM brain_card_edges e
         JOIN brain_cards s ON s.id = e.source_id
         JOIN brain_cards t ON t.id = e.target_id
         WHERE s.scope = 'seed-b' AND t.scope <> 'seed-b'`,
      )
      .all();
    expect(mirrorCross).toEqual([]);
    const mirrorResolved = db
      .prepare(
        `SELECT COUNT(*) AS n
         FROM brain_card_edges e
         JOIN brain_cards s ON s.id = e.source_id
         WHERE s.scope = 'seed-b' AND e.target_id IS NOT NULL`,
      )
      .get() as { n: number };
    expect(mirrorResolved.n).toBe(274);
  });
});
