import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { CardIndex, type CardRoot } from '../../electron/cards/index';
import {
  PLAYBOOKS,
  compileIndex,
  daysSince,
  fuseRanks,
  isStale,
  parseCard,
  wikilinks,
} from '../../electron/cards/model';
import {
  brainGetIndexTool,
  brainReadCardsTool,
  brainSearchTool,
  cardById,
  listCards,
} from '../../electron/cards/queries';
import { cardFolders, createCardFile, safeRel, saveCardFile } from '../../electron/cards/write';
import type { Logger } from '../../electron/log';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';

const NOW = new Date(2026, 11, 10);
const FAKE_TOKEN = ['ghp', 'abcdefghijklmnopqrstuvwxyz0123456789'].join('_');
const log = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
} as unknown as Logger;

const card = (props: Record<string, string | number>, body: string) =>
  `---\n${Object.entries(props)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n')}\n---\n${body}\n`;

describe('a card read from Markdown', () => {
  it('takes its six properties, title, summary and links, and falls back gently', () => {
    const c = parseCard(
      card(
        {
          id: 'mon-first-purchase',
          type: 'rule-card',
          domain: 'monetization',
          status: 'active',
          last_verified: '2026-09-01',
          review_cycle_days: 90,
          cover: 'covers/shop.webp',
        },
        '# First purchase under two minutes\n\nOffer one starter pack before minute two. See [[mon-starter-pack|the pack]] and [[shop-layout#Rows]].\n\n```\n[[not-a-link]]\n```\n![[shop.png]]',
      ),
      'file-name',
    );
    expect(c).toMatchObject({
      ownId: 'mon-first-purchase',
      title: 'First purchase under two minutes',
      type: 'rule-card',
      domain: 'monetization',
      status: 'active',
      lastVerified: '2026-09-01',
      reviewCycleDays: 90,
      cover: 'covers/shop.webp',
    });
    expect(c.summary).toMatch(/^Offer one starter pack before minute two/);
    expect(c.links).toEqual(['mon-starter-pack', 'shop-layout']);
    // No properties at all: a plain note named after its file.
    expect(parseCard('Just some text.', 'loose-note')).toMatchObject({
      ownId: null,
      title: 'loose-note',
      type: 'note',
      status: '',
      lastVerified: null,
      reviewCycleDays: null,
      summary: 'Just some text.',
    });
    // Nonsense values are dropped, not trusted.
    expect(
      parseCard(card({ type: 'malware', status: 'yes', last_verified: 'tomorrow', review_cycle_days: -4 }, 'x'), 'f'),
    ).toMatchObject({ type: 'note', status: '', lastVerified: null, reviewCycleDays: null });
    expect(wikilinks('`[[code]]` and [[real]] and [[real]]')).toEqual(['real']);
  });

  it('is stale past its review cycle, or never checked; never when it has no cycle or is retired', () => {
    expect(daysSince('2026-12-01', NOW)).toBe(9);
    expect(isStale({ lastVerified: '2026-09-01', reviewCycleDays: 90, status: 'active' }, NOW)).toBe(true);
    expect(isStale({ lastVerified: '2026-11-01', reviewCycleDays: 90, status: 'active' }, NOW)).toBe(false);
    expect(isStale({ lastVerified: null, reviewCycleDays: 90, status: 'active' }, NOW)).toBe(true);
    expect(isStale({ lastVerified: null, reviewCycleDays: null, status: 'active' }, NOW)).toBe(false);
    expect(isStale({ lastVerified: '2020-01-01', reviewCycleDays: 30, status: 'superseded' }, NOW)).toBe(false);
  });

  it('compiles a short index: what is there, then one line a card, within its budget', () => {
    const many = Array.from({ length: 400 }, (_, i) => ({
      id: `rule-${i}`,
      title: `Rule number ${i} with a fairly long title to fill the line`,
      type: 'rule-card',
      domain: i % 2 ? 'economy' : 'onboarding',
      status: i === 0 ? 'archived' : 'active',
      summary: 'A summary that says what the rule is and gives its number.',
      stale: i === 1,
    }));
    const { l0, l1 } = compileIndex('Demo Game', many);
    expect(l0).toContain('Demo Game: 399 cards (1 retired, not listed).');
    expect(l0).toContain('- economy (200)');
    expect(l0).toContain('1 past their review date');
    expect(l0.length).toBeLessThanOrEqual(2400);
    expect(l1.length).toBeLessThanOrEqual(9100);
    expect(l1).toContain('## economy');
    expect(l1).toContain('[[rule-1]]');
    expect(l1).not.toContain('[[rule-0]]');
    expect(l1).toMatch(/more cards not listed: use brain_search/);
    expect(
      fuseRanks([
        ['a', 'b', 'c'],
        ['c', 'a'],
      ]),
    ).toEqual(['a', 'c', 'b']);
  });
});

describe('the card index over files on disk', () => {
  let tmp: string;
  let db: DatabaseSync;
  let roots: CardRoot[];
  let index: CardIndex;
  const denied = (abs: string) => /secret/i.test(abs);
  const put = (root: string, rel: string, text: string) => {
    const abs = path.join(root, ...rel.split('/'));
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, text);
  };

  beforeEach(() => {
    tmp = mkdtempSync(path.join(os.tmpdir(), 'np-cards-'));
    db = openDatabase(':memory:');
    const store = new Store(db);
    const vault = path.join(tmp, 'vault');
    const alpha = path.join(tmp, 'alpha');
    const beta = path.join(tmp, 'beta');
    for (const d of [vault, alpha, beta]) mkdirSync(d);
    const a = store.addProject(alpha, 'Alpha Game');
    const b = store.addProject(beta, 'Beta Game');
    roots = [
      {
        scope: PLAYBOOKS,
        name: 'Playbooks',
        projectId: null,
        dir: vault,
        include: (rel) => /^(knowledge|library|\d\d-[^/]*)\//.test(rel),
      },
      { scope: 'alpha-game', name: 'Alpha Game', projectId: a.id, dir: alpha },
      { scope: 'beta-game', name: 'Beta Game', projectId: b.id, dir: beta },
    ];
    index = new CardIndex({ db, log, roots: () => roots, denied });

    put(vault, 'knowledge/START HERE.md', '# Start here\n\nThe shared knowledge.');
    put(
      vault,
      '30-Playbooks/pricing.md',
      card(
        { id: 'pb-pricing', type: 'sop', domain: 'marketing', status: 'active' },
        '# Pricing a small game\n\nPrice in tiers.',
      ),
    );
    put(vault, 'chats/Alpha/2026-12-01 Talk (4)/notes.md', '# Chat notes\n\nNot a playbook.');
    put(
      alpha,
      'docs/economy.md',
      card(
        {
          id: 'alpha-economy',
          type: 'rule-card',
          domain: 'economy',
          status: 'active',
          last_verified: '2026-06-01',
          review_cycle_days: 90,
        },
        '# Coins per minute\n\nA new player earns 40 coins a minute.\n\nSee [[pb-pricing]] and [[shop]] and [[beta-loop]].',
      ),
    );
    put(
      alpha,
      'docs/shop.md',
      card(
        { type: 'adr', domain: 'economy', status: 'active', cover: 'shop.webp' },
        '# Shop has three rows\n\nDecided on three rows.',
      ),
    );
    put(alpha, 'node_modules/pkg/README.md', '# A dependency');
    put(alpha, '.obsidian/workspace.md', '# Hidden');
    put(alpha, 'docs/secret-plan.md', '# Secret\n\nKeep out.');
    // A made-up token, put together here so no key-shaped text sits in the source.
    put(alpha, 'docs/key.md', `# Deploy\n\nUse token ${FAKE_TOKEN} to push.`);
    put(
      beta,
      'loop.md',
      card(
        { id: 'beta-loop', type: 'rule-card', domain: 'core-loop', status: 'draft' },
        '# Round length\n\nA round lasts ninety seconds. Coins matter less here.',
      ),
    );
  });

  afterEach(() => {
    index.close();
    db.close();
    rmSync(tmp, { recursive: true, force: true });
  });

  it('indexes notes by scope, skips what it must, and keeps secrets out', () => {
    const first = index.scan();
    expect(first).toMatchObject({ added: 6, changed: 0, removed: 0, total: 6 });
    const ids = listCards(db, {}, NOW)
      .cards.map((c) => c.id)
      .sort();
    expect(ids).toEqual([
      'alpha-economy',
      'alpha-game/docs/key',
      'alpha-game/docs/shop',
      'beta-loop',
      'pb-pricing',
      'playbooks/knowledge/START HERE',
    ]);
    // A redacted token never reaches the index.
    expect(cardById(db, 'alpha-game/docs/key', NOW)!.text).toContain('[REDACTED]');
    expect(cardById(db, 'alpha-game/docs/key', NOW)!.text).not.toContain(FAKE_TOKEN);
    // Nothing changed on disk: nothing is read again.
    expect(index.scan()).toMatchObject({ added: 0, changed: 0, removed: 0 });
  });

  it('follows the files: an edit, a delete, a duplicate id, a link out of the folder', () => {
    index.scan();
    put(
      roots[1]!.dir,
      'docs/shop.md',
      card({ type: 'adr', domain: 'economy', status: 'superseded' }, '# Shop has four rows\n\nChanged.'),
    );
    rmSync(path.join(roots[2]!.dir, 'loop.md'));
    // Another file claims an id that is taken: it gets a path id, the first keeps its own.
    put(roots[1]!.dir, 'docs/copy.md', card({ id: 'alpha-economy', type: 'note' }, '# Copy'));
    // A junction to somewhere else is not followed.
    const outside = path.join(tmp, 'outside');
    mkdirSync(outside);
    writeFileSync(path.join(outside, 'leak.md'), '# Leak');
    symlinkSync(outside, path.join(roots[1]!.dir, 'linked'), 'junction');
    expect(index.scan()).toMatchObject({ added: 1, changed: 1, removed: 1 });
    expect(cardById(db, 'alpha-game/docs/shop', NOW)!.card).toMatchObject({
      title: 'Shop has four rows',
      status: 'superseded',
    });
    expect(cardById(db, 'beta-loop', NOW)).toBeNull();
    // docs/copy.md sorts before docs/economy.md, so it keeps the id and the other goes by its path.
    expect(cardById(db, 'alpha-economy', NOW)!.card.path).toBe('docs/copy.md');
    expect(cardById(db, 'alpha-game/docs/economy', NOW)!.card.title).toBe('Coins per minute');
    // Its links moved with it.
    expect(cardById(db, 'alpha-game/docs/economy', NOW)!.links.map((l) => l.id)).toContain('pb-pricing');
    expect(listCards(db, {}, NOW).cards.some((c) => c.title === 'Leak')).toBe(false);
    // The index is disposable: thrown away and rebuilt, it is the same.
    const before = listCards(db, {}, NOW)
      .cards.map((c) => c.id)
      .sort();
    index.rebuild();
    expect(
      listCards(db, {}, NOW)
        .cards.map((c) => c.id)
        .sort(),
    ).toEqual(before);
  });

  it('resolves links: its own scope first, the playbooks, and a bridge into another project', () => {
    index.scan();
    const d = cardById(db, 'alpha-economy', NOW)!;
    expect(d.links.map((l) => l.id).sort()).toEqual(['alpha-game/docs/shop', 'beta-loop', 'pb-pricing']);
    expect(cardById(db, 'pb-pricing', NOW)!.backlinks.map((l) => l.id)).toEqual(['alpha-economy']);
    const edges = db
      .prepare('SELECT target_id, edge_type FROM brain_card_edges WHERE source_id = ? ORDER BY target_id')
      .all('alpha-economy');
    expect(edges).toEqual([
      { target_id: 'alpha-game/docs/shop', edge_type: 'wikilink' },
      { target_id: 'beta-loop', edge_type: 'bridge' },
      { target_id: 'pb-pricing', edge_type: 'wikilink' },
    ]);
  });

  it('lists for the Cards view: a scope, the three presets, a search', () => {
    index.scan();
    const alpha = listCards(db, { scope: 'alpha-game' }, NOW);
    expect(alpha.cards.map((c) => c.title)).toEqual(['Coins per minute', 'Deploy', 'Shop has three rows']);
    expect(alpha.scopes.map((s) => `${s.scope}:${s.count}`)).toEqual(['playbooks:2', 'alpha-game:3', 'beta-game:1']);
    expect(alpha.domains).toEqual(['economy']);
    expect(listCards(db, { scope: 'alpha-game', includePlaybooks: true }, NOW).total).toBe(5);
    expect(listCards(db, { preset: 'stale' }, NOW).cards.map((c) => c.id)).toEqual(['alpha-economy']);
    expect(listCards(db, { preset: 'adrs' }, NOW).cards.map((c) => c.id)).toEqual(['alpha-game/docs/shop']);
    expect(listCards(db, { preset: 'assets' }, NOW).cards.map((c) => c.id)).toEqual(['alpha-game/docs/shop']);
    expect(
      listCards(db, { query: 'coins' }, NOW)
        .cards.map((c) => c.id)
        .sort(),
    ).toEqual(['alpha-economy', 'beta-loop']);
    expect(listCards(db, { scope: 'alpha-game', query: 'coins' }, NOW).cards.map((c) => c.id)).toEqual([
      'alpha-economy',
    ]);
  });

  it('the three tools keep one project from bleeding into another', () => {
    index.scan();
    // No project named: the tool lists the scopes and nothing else.
    expect(brainGetIndexTool(db, {}, NOW)).toContain('- alpha-game (Alpha Game, 3 cards)');
    const idx = brainGetIndexTool(db, { project: 'Alpha Game' }, NOW);
    expect(idx).toContain('Alpha Game: 3 cards.');
    expect(idx).toContain('[[alpha-economy]] Coins per minute | rule-card, active, past review');
    expect(idx).not.toContain('beta-loop');
    expect(idx).not.toContain('pb-pricing');
    expect(brainGetIndexTool(db, { project: 'alpha-game', include_playbooks: true }, NOW)).toContain('[[pb-pricing]]');
    expect(brainGetIndexTool(db, { project: 'nope' }, NOW)).toContain('There is no project or scope named "nope"');

    const found = brainSearchTool(db, { query: 'coins', project: 'alpha-game' }, NOW);
    expect(found).toContain('[[alpha-economy]]');
    expect(found).not.toContain('beta-loop');
    const bridged = brainSearchTool(db, { query: 'coins', project: 'alpha-game', include_bridges: true }, NOW);
    expect(bridged).toContain('[[beta-loop]] Round length (from Beta Game)');
    expect(brainSearchTool(db, { query: 'zebra', project: 'alpha-game' }, NOW)).toContain('No card matches "zebra"');

    const read = brainReadCardsTool(
      db,
      { ids: ['[[alpha-economy]]', 'missing', 'pb-pricing', 'beta-loop', 'alpha-game/docs/shop'] },
      NOW,
    );
    expect(read).toContain('# Coins per minute');
    expect(read).toContain('Last checked 2026-06-01 (past its review date: it may be out of date).');
    expect(read).toContain('[[missing]]: there is no card with this id.');
    expect(read).toContain('# Pricing a small game');
    expect(read).toContain('Only the first 4 cards are read in one call');
    expect(read).not.toContain('Shop has three rows');
    expect(read.startsWith("From Nightport's card index")).toBe(true);
  });

  it('writes a card back to its file, and makes a new one, without leaving its folder', () => {
    index.scan();
    const deps = { roots: () => roots, denied };
    const file = path.join(roots[1]!.dir, 'docs', 'economy.md');
    saveCardFile(
      deps,
      { scope: 'alpha-game', path: 'docs/economy.md' },
      {
        type: 'rule-card',
        domain: 'economy',
        status: 'needs-review',
        lastVerified: '2026-12-10',
        reviewCycleDays: 30,
      },
    );
    const text = readFileSync(file, 'utf8');
    expect(text).toContain('id: alpha-economy');
    expect(text).toContain('status: needs-review');
    expect(text).toContain('last_verified: 2026-12-10');
    expect(text).toContain('# Coins per minute');
    index.scan();
    expect(cardById(db, 'alpha-economy', NOW)!.card).toMatchObject({ status: 'needs-review', stale: false });

    const rel = createCardFile(deps, {
      scope: PLAYBOOKS,
      folder: '50-Decisions',
      title: 'Use three shop rows',
      props: { type: 'adr', domain: 'economy', status: 'active', lastVerified: null, reviewCycleDays: null },
      body: 'We decided on three rows.',
    });
    expect(rel).toBe('50-Decisions/use-three-shop-rows.md');
    // The same title again gets its own file: nothing is replaced.
    expect(
      createCardFile(deps, {
        scope: PLAYBOOKS,
        folder: '50-Decisions',
        title: 'Use three shop rows',
        props: { type: 'adr', domain: '', status: '', lastVerified: null, reviewCycleDays: null },
        body: 'Again.',
      }),
    ).toBe('50-Decisions/use-three-shop-rows-2.md');
    index.scan();
    expect(cardById(db, 'use-three-shop-rows', NOW)!.card).toMatchObject({ type: 'adr', scope: PLAYBOOKS });
    expect(cardFolders(deps, 'alpha-game')).toContain('docs');
    expect(cardFolders(deps, PLAYBOOKS)).toEqual(expect.arrayContaining(['30-Playbooks', '50-Decisions', 'knowledge']));
    expect(cardFolders(deps, PLAYBOOKS)).not.toContain('chats');

    // What it refuses.
    const props = { type: 'note' as const, domain: '', status: '' as const, lastVerified: null, reviewCycleDays: null };
    expect(safeRel('../x')).toBeNull();
    expect(safeRel('.git/hooks')).toBeNull();
    expect(safeRel('C:\\Windows')).toBeNull();
    for (const folder of ['../outside', '.git/hooks', 'a/../../b'])
      expect(() => createCardFile(deps, { scope: 'alpha-game', folder, title: 'X', props, body: '' })).toThrow();
    expect(() => createCardFile(deps, { scope: PLAYBOOKS, folder: 'chats', title: 'X', props, body: '' })).toThrow(
      /not part of the playbooks/,
    );
    expect(() => saveCardFile(deps, { scope: 'alpha-game', path: 'docs/secret-plan.md' }, props)).toThrow(/read rules/);
    expect(() => saveCardFile(deps, { scope: 'alpha-game', path: '../beta/loop.md' }, props)).toThrow();
    expect(() =>
      saveCardFile(deps, { scope: 'alpha-game', path: 'docs/economy.md' }, { ...props, lastVerified: 'soon' }),
    ).toThrow(/year, month and day/);
    const outside = path.join(tmp, 'elsewhere');
    mkdirSync(outside);
    symlinkSync(outside, path.join(roots[1]!.dir, 'jump'), 'junction');
    expect(() =>
      createCardFile(deps, { scope: 'alpha-game', folder: 'jump', title: 'Escape', props, body: '' }),
    ).toThrow(/outside its folder/);
    expect(existsSync(path.join(outside, 'escape.md'))).toBe(false);
  });
});
