import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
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
  resolveScope,
} from '../../electron/cards/queries';
import { cardFolders, createCardFile, safeRel, saveCardFile } from '../../electron/cards/write';
import type { Logger } from '../../electron/log';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import { FolderWatch } from '../../electron/watch-folder';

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

  it('a slow first scan reads project by project, and whoever asks meanwhile gets the whole index', async () => {
    const slow = index.scanSlowly();
    const total = () => listCards(db, {}, NOW).cards.length;
    // The folders are read off this thread: nothing is in the index yet, and nothing was held up.
    expect(total()).toBe(0);
    await index.current();
    expect(total()).toBe(6);
    await slow;
    expect(total()).toBe(6);
    // Left alone it gets there by itself, and a project that is gone goes too.
    roots = roots.slice(0, 2);
    await index.scanSlowly();
    expect(total()).toBe(5);
  });

  it('when Windows says only that something changed, the project is read in the background, and not over and over', async () => {
    await index.scanSlowly();
    const watcher = index as unknown as {
      touch(scope: string, rel: string): void;
      readAt: Map<string, number>;
      reading: Promise<void> | null;
    };
    const has = (id: string) => cardById(db, id, NOW) !== null;
    const alpha = roots[1]!.dir;
    const longAgo = () => watcher.readAt.set('alpha-game', performance.now() - 120_000);

    longAgo();
    put(alpha, 'docs/one.md', '# One');
    rmSync(path.join(alpha, 'docs/shop.md'));
    watcher.touch('alpha-game', '');
    index.flush();
    // Under way, and whoever asks isn't made to wait for it.
    expect(watcher.reading).not.toBeNull();
    await index.current();
    expect(has('alpha-game/docs/one')).toBe(false);
    await watcher.reading;
    expect(has('alpha-game/docs/one')).toBe(true);
    expect(has('alpha-game/docs/shop')).toBe(false);

    // The same again right after: that waits its turn, but a file the watcher names doesn't.
    put(alpha, 'docs/two.md', '# Two');
    put(alpha, 'docs/three.md', '# Three');
    watcher.touch('alpha-game', '');
    watcher.touch('alpha-game', 'docs/three.md');
    index.flush();
    expect(has('alpha-game/docs/three')).toBe(true);
    await watcher.reading;
    expect(has('alpha-game/docs/two')).toBe(false);
    longAgo();
    index.flush();
    await watcher.reading;
    expect(has('alpha-game/docs/two')).toBe(true);
  });

  it('a file made or deleted while a project is read ends up as it is on disk', async () => {
    await index.scanSlowly();
    const alpha = roots[1]!.dir;
    const warned: string[] = [];
    log.warn = ((event: string) => void warned.push(event)) as typeof log.warn;
    const inner = index as unknown as { walkSlowly(...a: unknown[]): Promise<void> };
    const walk = inner.walkSlowly.bind(index);
    inner.walkSlowly = async (...a) => {
      await walk(...a);
      if (a[1] !== '') return;
      // Behind the walk's back: a new file, read by its name, and one the walk listed that goes.
      put(alpha, 'docs/new.md', '# New');
      index.scan(new Map([['alpha-game', new Set(['docs/new.md'])]]));
      rmSync(path.join(alpha, 'docs/shop.md'));
    };
    await index.scanSlowly(['alpha-game']);
    log.warn = () => undefined;
    expect(cardById(db, 'alpha-game/docs/new', NOW)).not.toBeNull();
    expect(cardById(db, 'alpha-game/docs/shop', NOW)).toBeNull();
    expect(warned).toEqual([]);
  });

  /** Has every slow reading stop before it starts, until let go; says which were begun, in order. */
  function heldUp() {
    const inner = index as unknown as { walkSlowly(...a: unknown[]): Promise<void> };
    const walk = inner.walkSlowly.bind(index);
    const begun: string[] = [];
    const held: (() => void)[] = [];
    inner.walkSlowly = async (...a) => {
      if (a[1] === '') {
        begun.push((a[0] as CardRoot).scope);
        await new Promise<void>((go) => held.push(go));
      }
      return walk(...a);
    };
    const letGo = async () => {
      await vi.waitFor(() => expect(held.length).toBeGreaterThan(0));
      held.shift()!();
    };
    return { begun, letGo };
  }

  it('whoever asks waits for what they asked for, not for every project', async () => {
    const { begun, letGo } = heldUp();
    const all = index.scanSlowly();
    const beta = index.current('Beta-Game');
    await letGo(); // the playbooks, under way already
    await letGo(); // then the one somebody waits for
    await beta;
    expect(begun.slice(0, 2)).toEqual([PLAYBOOKS, 'beta-game']);
    expect(cardById(db, 'beta-loop', NOW)).not.toBeNull();
    // Alpha was never read: who asks for everything waits for it, and for nothing else.
    let answered = false;
    const rest = index.current().then(() => (answered = true));
    await new Promise((r) => setTimeout(r, 20));
    expect(answered).toBe(false);
    await letGo();
    await rest;
    await all;
    expect(listCards(db, {}, NOW).cards).toHaveLength(6);

    // The next start: what the last run knew is there at once, and is read again behind the answer.
    index.close();
    index = new CardIndex({ db, log, roots: () => roots, denied });
    const next = heldUp();
    const again = index.scanSlowly();
    await index.current();
    expect(next.begun).toEqual([PLAYBOOKS]);
    for (const _ of roots) await next.letGo();
    await again;
    expect(next.begun).toEqual([PLAYBOOKS, 'alpha-game', 'beta-game']);
  });

  it('lets go whoever waits when it closes', async () => {
    heldUp();
    const waits = Promise.all([index.scanSlowly(), index.current('alpha-game')]);
    index.close();
    await waits;
  });

  it('a project that moved to another folder while it was read is read again there, before anyone is answered', async () => {
    await index.scanSlowly();
    const { letGo } = heldUp();
    const first = index.scanSlowly(['alpha-game']);
    const moved = path.join(tmp, 'moved');
    put(moved, 'docs/new-place.md', '# New place');
    roots = roots.map((r) => (r.scope === 'alpha-game' ? { ...r, dir: moved } : r));
    const second = index.scanSlowly(['alpha-game']);
    await letGo();
    await letGo();
    await Promise.all([first, second]);
    expect(cardById(db, 'alpha-game/docs/new-place', NOW)).not.toBeNull();
    expect(cardById(db, 'alpha-game/docs/shop', NOW)).toBeNull();
  });

  it('a note renamed only in its capitals while its project is read keeps its card', async () => {
    await index.scanSlowly();
    const inner = index as unknown as {
      walkSlowly(...a: unknown[]): Promise<void>;
      indexFile(root: CardRoot, rel: string, existing: unknown): unknown;
    };
    const [walk, indexFile] = [inner.walkSlowly.bind(index), inner.indexFile.bind(index)];
    inner.walkSlowly = async (...a) => {
      await walk(...a);
      if (a[1] !== '') return;
      (a[2] as string[]).push('docs/Shop.md');
      index.scan(new Map([['alpha-game', new Set(['docs/shop.md'])]]));
    };
    // As on a disk that tells capitals apart: the old name is gone.
    inner.indexFile = (root, rel, existing) => {
      if (rel === 'docs/Shop.md') throw Object.assign(new Error('gone'), { code: 'ENOENT' });
      return indexFile(root, rel, existing);
    };
    await index.scanSlowly(['alpha-game']);
    expect(cardById(db, 'alpha-game/docs/shop', NOW)).not.toBeNull();
  });

  it('a new project does not cost the others what their watchers had yet to say', async () => {
    const all = roots;
    roots = all.slice(0, 2);
    index.watch();
    await index.scanSlowly();
    // Let the watchers settle, then a note and a new project in one breath.
    await new Promise((r) => setTimeout(r, 200));
    put(roots[1]!.dir, 'docs/late.md', '# Late');
    roots = all;
    index.watch();
    await index.scanSlowly(['beta-game']);
    await vi.waitFor(() => expect(cardById(db, 'alpha-game/docs/late', NOW)).not.toBeNull(), { timeout: 5000 });
    // The new one is watched too, and a project that went isn't any more.
    put(roots[2]!.dir, 'later.md', '# Later');
    await vi.waitFor(() => expect(cardById(db, 'beta-game/later', NOW)).not.toBeNull(), { timeout: 5000 });
    roots = all.slice(0, 1);
    index.watch();
    expect([...(index as unknown as { watchers: Map<string, unknown> }).watchers.keys()]).toEqual([
      `${PLAYBOOKS}|${all[0]!.dir}`,
    ]);
  });

  it('a project folder that is deleted keeps nothing busy, and one made again in its place is read and watched', async () => {
    const lost = vi.spyOn(FolderWatch.prototype as unknown as { lost(...a: unknown[]): void }, 'lost');
    index.watch();
    await index.scanSlowly();
    await new Promise((r) => setTimeout(r, 200));
    const [alpha, beta] = [roots[1]!.dir, roots[2]!.dir];
    rmSync(alpha, { recursive: true });
    if (process.platform === 'win32') await vi.waitFor(() => expect(lost).toHaveBeenCalledTimes(1), { timeout: 5000 });
    // The others are still heard.
    put(beta, 'while-gone.md', '# While it was gone');
    await vi.waitFor(() => expect(cardById(db, 'beta-game/while-gone', NOW)).not.toBeNull(), { timeout: 5000 });
    expect(lost.mock.calls.length).toBeLessThan(2);
    // Made again before anybody asked: the same project in the same place, and not the same folder.
    put(alpha, 'docs/again.md', '# Again');
    index.watch();
    await index.current('alpha-game');
    expect(cardById(db, 'alpha-game/docs/again', NOW)).not.toBeNull();
    expect(cardById(db, 'alpha-game/docs/shop', NOW)).toBeNull();
    put(alpha, 'docs/more.md', '# More');
    await vi.waitFor(() => expect(cardById(db, 'alpha-game/docs/more', NOW)).not.toBeNull(), { timeout: 5000 });
    lost.mockRestore();
  });

  it('a folder moved away and another put in its place is the other one from then on', async () => {
    index.watch();
    await index.scanSlowly();
    const alpha = roots[1]!.dir;
    renameSync(alpha, path.join(tmp, 'alpha-old'));
    put(alpha, 'docs/other.md', '# The other folder');
    index.watch();
    await index.current('alpha-game');
    expect(cardById(db, 'alpha-game/docs/other', NOW)).not.toBeNull();
    expect(cardById(db, 'alpha-economy', NOW)).toBeNull();
    put(alpha, 'docs/more.md', '# More');
    await vi.waitFor(() => expect(cardById(db, 'alpha-game/docs/more', NOW)).not.toBeNull(), { timeout: 5000 });
    put(path.join(tmp, 'alpha-old'), 'docs/stray.md', '# Stray');
    await new Promise((r) => setTimeout(r, 900));
    expect(cardById(db, 'alpha-game/docs/stray', NOW)).toBeNull();
  });

  /** As the app does each time somebody asks for cards: a project whose folder is missing is only watched. */
  function asked(ids = roots) {
    const there = () => ids.filter((r) => existsSync(r.dir));
    index.close();
    index = new CardIndex({
      db,
      log,
      denied,
      roots: there,
      watched: () => ids.map((r) => ({ ...r, missing: !existsSync(r.dir) })),
    });
    return async (scope?: string) => {
      index.watch();
      void index.scanSlowly(index.unread());
      await index.current(scope);
    };
  }
  /** The folders read whole, in order. */
  function wholeReads() {
    const inner = index as unknown as { reread(scope: string): Promise<unknown> };
    const [real, reads] = [inner.reread.bind(index), [] as string[]];
    inner.reread = (scope) => {
      reads.push(scope);
      return real(scope);
    };
    return reads;
  }
  const soonLooks = () =>
    vi.spyOn(FolderWatch.prototype as unknown as { every: number }, 'every', 'get').mockReturnValue(60);

  it('a project folder that is missing is waited for, also when somebody asks meanwhile, and is no scope until then', async () => {
    const looks = soonLooks();
    const alpha = roots[1]!.dir;
    const ask = asked();
    await ask();
    await index.current('alpha-game');
    await new Promise((r) => setTimeout(r, 200));
    rmSync(alpha, { recursive: true });
    await ask();
    expect(cardById(db, 'alpha-game/docs/shop', NOW)).toBeNull();
    expect(index.unread()).toEqual([]);
    // Nobody asks from here on.
    put(alpha, 'docs/again.md', '# Again');
    await vi.waitFor(() => expect(cardById(db, 'alpha-game/docs/again', NOW)).not.toBeNull(), { timeout: 5000 });
    put(alpha, 'docs/more.md', '# More');
    await vi.waitFor(() => expect(cardById(db, 'alpha-game/docs/more', NOW)).not.toBeNull(), { timeout: 5000 });
    looks.mockRestore();
  });

  it('a big project is read a little at a time, and its links point where they should at the end', async () => {
    const alpha = roots[1]!.dir;
    for (let i = 0; i < 40; i++) put(alpha, `docs/big/n${i}.md`, `# Note ${i}\n\nSee [[n${(i + 1) % 40}]].`);
    const inner = index as unknown as { indexFile(...a: unknown[]): unknown };
    const indexFile = inner.indexFile.bind(index);
    let turns = 0;
    const beat = setInterval(() => (turns += 1), 1);
    inner.indexFile = (...a) => {
      for (const end = performance.now() + 5; performance.now() < end; );
      return indexFile(...a);
    };
    const said: object[] = [];
    log.info = ((event: string, o: object) => void (event === 'card_index_scanned' && said.push(o))) as typeof log.info;
    try {
      await index.scanSlowly(['alpha-game']);
    } finally {
      clearInterval(beat);
      log.info = () => undefined;
    }
    // 43 notes at 5 ms each, 12 ms at a stretch; the scan at the end looks at each once more.
    expect(turns).toBeGreaterThan(8);
    expect(said).toEqual([{ added: 43, changed: 0, removed: 0, total: 43 }]);
    const point = db.prepare(
      "SELECT target_id FROM brain_card_edges WHERE source_id LIKE 'alpha-game/docs/big/%' ORDER BY source_id",
    );
    expect(point.all().every((e) => /^alpha-game\/docs\/big\/n\d+$/.test(String(e.target_id)))).toBe(true);
    expect(point.all()).toHaveLength(40);
  });

  it('keeps every note when the project folder is aside for a moment while it is read', async () => {
    const alpha = roots[1]!.dir;
    const away = `${alpha}-away`;
    for (const dir of ['a', 'b', 'c', 'd']) for (let i = 0; i < 3; i++) put(alpha, `${dir}/n${i}.md`, `# ${dir}${i}`);
    asked();
    const cards = () => listCards(db, { scope: 'alpha-game' }, NOW).total;
    await index.scanSlowly();
    index.watch();
    expect(cards()).toBe(15);
    const inner = index as unknown as {
      walkSlowly(...a: unknown[]): Promise<void>;
      readAhead(...a: unknown[]): Promise<void>;
      whole: Set<string>;
      notBefore: Map<string, number>;
    };
    const [walk, readAhead] = [inner.walkSlowly.bind(index), inner.readAhead.bind(index)];
    // It goes when the walk starts or is half way, and is back before what was found is read, after that, or not yet.
    for (const [goes, back] of [
      ['', 1],
      ['c', 1],
      ['b', 2],
      ['c', 9],
    ] as const) {
      let reads = 0;
      inner.walkSlowly = async (...a) => {
        if (a[1] === goes && !reads) renameSync(alpha, away);
        return walk(...a);
      };
      inner.readAhead = async (...a) => {
        if (++reads === back) renameSync(away, alpha);
        return readAhead(...a);
      };
      await index.scanSlowly(['alpha-game']);
      expect([goes, back, cards()]).toEqual([goes, back, 15]);
      if (back < 9) continue;
      // Still aside: read once it is back, and not over and over until then.
      expect([[...inner.whole], index.unread()]).toEqual([['alpha-game'], []]);
      expect(inner.notBefore.get('alpha-game')! - performance.now()).toBeGreaterThan(5000);
      renameSync(away, alpha);
    }
    Object.assign(inner, { walkSlowly: walk, readAhead });
    // A folder deleted for good while the project is read: its notes go.
    inner.walkSlowly = async (...a) => {
      if (a[1] === 'c') rmSync(path.join(alpha, 'c'), { recursive: true, force: true });
      return walk(...a);
    };
    await index.scanSlowly(['alpha-game']);
    expect(cards()).toBe(12);
  });

  it('keeps every note when the project folder goes in the middle of a scan', async () => {
    const alpha = roots[1]!.dir;
    const away = `${alpha}-away`;
    asked();
    await index.scanSlowly();
    const cards = () => listCards(db, { scope: 'alpha-game' }, NOW).total;
    expect(cards()).toBe(3);
    type Inner = Record<'indexFile' | 'under' | 'walk', (...a: unknown[]) => unknown> & { lost: string[] };
    const inner = index as unknown as Inner;
    for (const [step, only] of [
      ['indexFile', null],
      ['walk', null],
      ['under', new Set(['docs/shop.md', 'docs/economy.md'])],
      ['under', new Set(['docs'])],
    ] as const) {
      const real = inner[step].bind(index);
      let first = true;
      inner[step] = (...a) => {
        if (first) renameSync(alpha, away);
        first = false;
        return real(...a);
      };
      expect(() => index.scan(new Map([['alpha-game', only]]))).toThrow(/went away/);
      inner[step] = real;
      renameSync(away, alpha);
      expect([step, cards()]).toEqual([step, 3]);
    }
    // Aside for one note only, and back before the scan is through.
    const indexFile = inner.indexFile.bind(index);
    inner.indexFile = (...a) => {
      if (a[1] !== 'docs/shop.md') return indexFile(...a);
      throw Object.assign(new Error('gone'), { code: 'ENOENT' });
    };
    expect(() => index.scan(new Map([['alpha-game', null]]))).toThrow(/went away/);
    inner.indexFile = indexFile;
    expect(cards()).toBe(3);
    // One that is deleted goes, named or not.
    rmSync(path.join(alpha, 'docs/shop.md'));
    index.scan(new Map([['alpha-game', new Set(['docs/shop.md'])]]));
    rmSync(path.join(alpha, 'docs/key.md'));
    index.scan(new Map([['alpha-game', null]]));
    expect(cards()).toBe(1);
  });

  it('a note whose name changed only in its capitals has one card, in any alphabet', async () => {
    const alpha = roots[1]!.dir;
    const names = {
      '\u00dcbersicht.md': '\u00fcbersicht.md',
      '\u041f\u043b\u0430\u043d.md': '\u043f\u043b\u0430\u043d.md',
      'Plan.md': 'plan.md',
    };
    for (const was of Object.keys(names)) put(alpha, `docs/${was}`, `# ${was}\n\nold words`);
    await index.scanSlowly();
    const cards = () => listCards(db, { scope: 'alpha-game' }, NOW);
    expect(cards().total).toBe(6);
    for (const [was, now] of Object.entries(names))
      renameSync(path.join(alpha, 'docs', was), path.join(alpha, 'docs', now));
    await index.scanSlowly(['alpha-game']);
    expect(cards().total).toBe(6);
    for (const now of Object.values(names)) put(alpha, `docs/${now}`, `# ${now}\n\nnew words, and more of them`);
    await index.scanSlowly(['alpha-game']);
    expect(cards().total).toBe(6);
    expect(cards().cards.filter((c) => /^old/.test(c.summary))).toEqual([]);
    expect(cards().cards.filter((c) => /^new/.test(c.summary))).toHaveLength(3);
    // Under the name it has now: where capitals count, the old one opens nothing.
    const paths = () => cards().cards.map((c) => c.path);
    for (const now of Object.values(names)) expect(paths()).toContain(`docs/${now}`);
    // An older version left two of one: the next whole read makes it one again.
    db.exec(`INSERT INTO brain_cards (id, scope, project_id, path, title, type, domain, status, summary, content_hash, mtime_ms, size, text)
      SELECT 'twice', scope, project_id, 'docs/\u00dcbersicht.md', title, type, domain, status, 'old', content_hash, mtime_ms, size, text
      FROM brain_cards WHERE path = 'docs/\u00fcbersicht.md'`);
    expect(cards().total).toBe(7);
    await index.scanSlowly(['alpha-game']);
    expect(cards().total).toBe(6);
    expect(paths()).toContain('docs/\u00fcbersicht.md');
  });

  it('points links at their cards also when it was closed while it read ahead', async () => {
    const alpha = roots[1]!.dir;
    await index.scanSlowly();
    put(alpha, 'docs/new.md', '# New\n\nSee [[shop]].');
    const inner = index as unknown as { readAhead(...a: unknown[]): Promise<void> };
    const readAhead = inner.readAhead.bind(index);
    inner.readAhead = async (...a) => {
      await readAhead(...a);
      index.close();
    };
    await index.scanSlowly(['alpha-game']);
    const link = () =>
      db.prepare("SELECT target_id FROM brain_card_edges WHERE source_id = 'alpha-game/docs/new'").all();
    expect(link()).toEqual([{ target_id: null }]);
    index = new CardIndex({ db, log, roots: () => roots, denied });
    await index.scanSlowly();
    expect(link()).toEqual([{ target_id: 'alpha-game/docs/shop' }]);
  });

  it('a project folder aside while the index is tidied is read again right after', async () => {
    const alpha = roots[1]!.dir;
    asked();
    await index.scanSlowly();
    index.watch();
    renameSync(alpha, `${alpha}-away`);
    // Late, after a try that failed: its watch has not looked since.
    Object.assign(index, { untidy: -Infinity });
    const inner = index as unknown as { tidy(): boolean; reread(scope: string): Promise<string> };
    const tidy = inner.tidy.bind(index);
    inner.tidy = () => {
      const done = tidy();
      expect(cardById(db, 'alpha-game/docs/shop', NOW)).toBeNull();
      renameSync(`${alpha}-away`, alpha);
      return done;
    };
    index.flush();
    await vi.waitFor(() => expect(cardById(db, 'alpha-game/docs/shop', NOW)).not.toBeNull());
  });

  it('has no notes of a project whose folder is gone, however often it comes and goes and whoever asks', async () => {
    const looks = soonLooks();
    const alpha = roots[1]!.dir;
    const ask = asked();
    await ask();
    await index.current('alpha-game');
    const shop = () => cardById(db, 'alpha-game/docs/shop', NOW);
    const links = () => db.prepare("SELECT 1 FROM brain_card_edges WHERE source_id = 'alpha-economy'").all().length;
    expect([shop() !== null, links()]).toEqual([true, 3]);
    for (const asks of [true, false, false]) {
      renameSync(alpha, `${alpha}-away`);
      if (asks) await ask();
      await vi.waitFor(() => expect(shop()).toBeNull(), { timeout: 5000 });
      expect(links()).toBe(0);
      expect(cardById(db, 'beta-loop', NOW)).not.toBeNull();
      renameSync(`${alpha}-away`, alpha);
      // Before its watch has looked again: whoever asks now waits for it to be read.
      expect(index.unread()).toEqual(['alpha-game']);
      await vi.waitFor(() => expect(shop()).not.toBeNull(), { timeout: 5000 });
    }
    looks.mockRestore();
  });

  it('what changed in a project folder that was not there for a moment is read once it is back', async () => {
    const alpha = roots[1]!.dir;
    const ask = asked();
    await ask();
    await index.current('alpha-game');
    // Not the first time it is away: before, for long enough that its watch knew.
    renameSync(alpha, `${alpha}-away`);
    index.watch();
    renameSync(`${alpha}-away`, alpha);
    index.watch();
    await index.current('alpha-game');
    await vi.waitFor(() => expect(index.unread()).toEqual([]));
    const inner = index as unknown as {
      touch(scope: string, rel: string): void;
      readAt: Map<string, number>;
      notBefore: Map<string, number>;
      whole: Set<string>;
    };
    put(alpha, 'docs/late.md', '# Late');
    rmSync(path.join(alpha, 'docs/shop.md'));
    inner.touch('alpha-game', 'docs/late.md');
    inner.touch('alpha-game', 'docs/shop.md');
    renameSync(alpha, `${alpha}-away`);
    const reads = wholeReads();
    inner.readAt.set('alpha-game', -120_000);
    index.flush();
    // Tried, and not over and over: it waits a little.
    await vi.waitFor(() => expect(reads).toEqual(['alpha-game']));
    await new Promise((r) => setTimeout(r, 700));
    expect([reads.length, [...inner.whole]]).toEqual([1, ['alpha-game']]);
    renameSync(`${alpha}-away`, alpha);
    inner.notBefore.clear();
    index.flush();
    await vi.waitFor(() => expect(cardById(db, 'alpha-game/docs/late', NOW)).not.toBeNull(), { timeout: 5000 });
    expect(cardById(db, 'alpha-game/docs/shop', NOW)).toBeNull();
    expect(inner.whole.size).toBe(0);
  });

  it('knows which projects it has not read as they are now', async () => {
    const ask = asked();
    await ask();
    await vi.waitFor(() => expect(index.unread()).toEqual([]));
    // Another folder for the same project.
    const moved = path.join(tmp, 'moved');
    put(moved, 'docs/new-place.md', '# New place');
    const alpha = roots[1]!;
    const was = alpha.dir;
    alpha.dir = moved;
    await ask('alpha-game');
    expect(cardById(db, 'alpha-game/docs/new-place', NOW)).not.toBeNull();
    expect(cardById(db, 'alpha-game/docs/shop', NOW)).toBeNull();
    alpha.dir = was;
    await ask('alpha-game');
    expect(cardById(db, 'alpha-game/docs/shop', NOW)).not.toBeNull();
    // One whose folder went while nobody watches: dropped, asked for in vain, and unread once it is back.
    vi.spyOn(index, 'watch').mockReturnValue();
    renameSync(was, `${was}-away`);
    for (const scopes of [[], ['alpha-game']]) {
      await index.scanSlowly(scopes);
      expect(cardById(db, 'alpha-game/docs/shop', NOW)).toBeNull();
      renameSync(`${was}-away`, was);
      expect(index.unread()).toEqual(['alpha-game']);
      renameSync(was, `${was}-away`);
    }
  });

  it('a missing project folder is not asked for on this thread: on a drive that is away that takes seconds', () => {
    const look = vi.spyOn(FolderWatch.prototype, 'look');
    asked();
    rmSync(roots[1]!.dir, { recursive: true });
    index.watch();
    expect(look.mock.calls).toEqual([[true], [false], [true]]);
    look.mockRestore();
  });

  it('a project folder that another took the place of is read once, and what somebody waits for goes first', async () => {
    const ask = asked();
    await ask();
    await index.current('beta-game');
    const swap = (r: CardRoot) => {
      renameSync(r.dir, `${r.dir}-old`);
      put(r.dir, 'new.md', '# New');
    };
    swap(roots[1]!);
    swap(roots[2]!);
    const reads = wholeReads();
    index.watch();
    await index.current('beta-game');
    expect(cardById(db, 'beta-game/new', NOW)).not.toBeNull();
    expect(cardById(db, 'alpha-game/new', NOW)).toBeNull();
    await index.current('alpha-game');
    expect(reads).toEqual(['beta-game', 'alpha-game']);
    await new Promise((r) => setTimeout(r, 700));
    expect(reads).toHaveLength(2);
  });

  it('a project folder replaced while it is read is read again before anybody is answered', async () => {
    const ask = asked();
    await ask();
    await index.current('beta-game');
    const { begun, letGo } = heldUp();
    const alpha = roots[1]!.dir;
    const first = index.scanSlowly(['alpha-game']);
    renameSync(alpha, `${alpha}-old`);
    put(alpha, 'docs/new.md', '# New');
    expect(index.unread()).not.toContain('alpha-game');
    index.watch();
    expect(index.unread()).toContain('alpha-game');
    let answered = false;
    const second = index.current('alpha-game').then(() => (answered = true));
    // The old folder's reading ends: that is nobody's answer.
    await letGo();
    await vi.waitFor(() => expect(begun).toHaveLength(2));
    expect(answered).toBe(false);
    await letGo();
    await Promise.all([first, second]);
    expect(cardById(db, 'alpha-game/docs/new', NOW)).not.toBeNull();
    expect(cardById(db, 'alpha-economy', NOW)).toBeNull();
    expect(begun).toHaveLength(2);
  });

  it('whoever asks for a project that is being read just then waits for that reading, not for one more', async () => {
    const ask = asked();
    await ask();
    await index.current('beta-game');
    const { begun, letGo } = heldUp();
    const inner = index as unknown as { readAt: Map<string, number>; whole: Set<string> };
    inner.readAt.delete('alpha-game');
    inner.whole.add('alpha-game');
    index.flush();
    const answer = index.current('alpha-game');
    await letGo();
    await answer;
    expect(begun).toEqual(['alpha-game']);
  });

  it('a project being read for the first time is not read twice because another one came', async () => {
    const all = roots;
    roots = roots.slice(0, 2);
    index = new CardIndex({ db, log, roots: () => roots, denied });
    const { begun, letGo } = heldUp();
    const first = index.scanSlowly(index.unread());
    await letGo();
    await vi.waitFor(() => expect(begun).toEqual([PLAYBOOKS, 'alpha-game']));
    roots = all;
    expect(index.unread()).toEqual(['beta-game']);
    const second = index.scanSlowly(index.unread());
    await letGo();
    await letGo();
    await Promise.all([first, second]);
    expect(begun).toEqual([PLAYBOOKS, 'alpha-game', 'beta-game']);
  });

  it('a first reading that finds the database held is made after a rest, and waits for it once only', async () => {
    const real = index.scan.bind(index);
    index.scan();
    put(roots[1]!.dir, 'docs/late.md', '# Late');
    roots = roots.slice(0, 2);
    let tries = 0;
    index.scan = () => {
      tries += 1;
      throw new Error('database is locked');
    };
    const rest = vi.spyOn(performance, 'now');
    const now = performance.now();
    rest.mockImplementation(() => now);
    db.exec("DELETE FROM brain_cards WHERE scope = 'alpha-game'");
    await index.scanSlowly();
    // Whoever asks meanwhile gets what there is, also for a project without any notes.
    await index.current();
    await index.current('alpha-game');
    await new Promise((r) => setTimeout(r, 50));
    expect(tries).toBe(1);
    // A minute later it is still held: once again, not once for each project.
    rest.mockImplementation(() => now + 60_001);
    index.flush();
    await new Promise((r) => setTimeout(r, 50));
    expect(tries).toBe(2);
    index.scan = real;
    rest.mockImplementation(() => now + 120_002);
    index.flush();
    await vi.waitFor(() => expect(cardById(db, 'alpha-game/docs/late', NOW)).not.toBeNull());
    expect(cardById(db, 'beta-loop', NOW)).toBeNull();
    rest.mockRestore();
  });

  it('what could not be written down is read again after a rest', async () => {
    await index.scanSlowly();
    const inner = index as unknown as {
      touch(scope: string, rel: string): void;
      readAt: Map<string, number>;
      whole: Set<string>;
    };
    const longAgo = () => inner.readAt.set('alpha-game', performance.now() - 120_000);
    const scan = vi.spyOn(index, 'scan').mockImplementation(() => {
      throw new Error('database is locked');
    });
    longAgo();
    put(roots[1]!.dir, 'docs/late.md', '# Late');
    inner.touch('alpha-game', 'docs/late.md');
    index.flush();
    // Not at once: whatever is in the way is still there.
    expect([scan.mock.calls.length, [...inner.whole]]).toEqual([1, ['alpha-game']]);
    longAgo();
    index.flush();
    await vi.waitFor(() => expect([scan.mock.calls.length, [...inner.whole]]).toEqual([2, ['alpha-game']]));
    await new Promise((r) => setTimeout(r, 100));
    expect(scan).toHaveBeenCalledTimes(2);
    scan.mockRestore();
    longAgo();
    index.flush();
    await vi.waitFor(() => expect(cardById(db, 'alpha-game/docs/late', NOW)).not.toBeNull());
    expect(inner.whole.size).toBe(0);
  });

  it('waits its turn when the memory server of a chat writes at the same moment, and loses nothing', async () => {
    const file = path.join(tmp, 'index.db');
    const mine = openDatabase(file);
    const theirs = openDatabase(file);
    theirs.exec('PRAGMA busy_timeout = 0');
    const own = new CardIndex({ db: mine, log, roots: () => roots, denied });
    try {
      mine.exec("INSERT INTO projects (path, name) VALUES ('C:/a', 'a'), ('C:/b', 'b')");
      const inner = own as unknown as { indexFile(...a: unknown[]): unknown };
      const indexFile = inner.indexFile.bind(own);
      const answers: string[] = [];
      inner.indexFile = (...a) => {
        try {
          theirs.exec("INSERT INTO projects (path, name) VALUES (hex(randomblob(8)), 'theirs')");
          answers.push('written');
        } catch (e) {
          answers.push(String(e));
        }
        return indexFile(...a);
      };
      await own.scanSlowly();
      expect(new Set(answers)).toEqual(new Set(['Error: database is locked']));
      expect(cardById(mine, 'alpha-game/docs/shop', NOW)).not.toBeNull();
      expect((await own.rebuild()).total).toBe(6);
    } finally {
      own.close();
      mine.close();
      theirs.close();
    }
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

  it('follows the files: an edit, a delete, a duplicate id, a link out of the folder', async () => {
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
    await index.rebuild();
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

  it('the notes of a project are found by its name also when an old one of that name lost its folder', () => {
    const moved = path.join(tmp, 'moved');
    put(moved, 'docs/plan.md', '# The plan');
    const again = new Store(db).addProject(moved, 'Alpha Game');
    const scope = `alpha-game-${again.id}`;
    const both = [...roots, { scope, name: 'Alpha Game', projectId: again.id, dir: moved }];
    roots = both.filter((r) => r.scope !== 'alpha-game');
    index.scan();
    for (const name of ['Alpha Game', 'alpha-game', scope, scope.toUpperCase()]) {
      expect(resolveScope(db, name)).toBe(scope);
      expect(brainGetIndexTool(db, { project: name }, NOW)).toContain('The plan');
    }
    expect(brainSearchTool(db, { query: 'plan', project: 'Alpha Game' }, NOW)).toContain('The plan');
    expect(brainGetIndexTool(db, { project: 'Alpha Game' }, NOW)).not.toContain('Another project');
    // With both there the first has the name, and says how to get at the other.
    roots = both;
    index.scan();
    expect(resolveScope(db, 'Alpha Game')).toBe('alpha-game');
    expect(resolveScope(db, scope)).toBe(scope);
    const first = brainGetIndexTool(db, { project: 'Alpha Game' }, NOW);
    expect(first).not.toContain('The plan');
    expect(first).toContain(`Another project has this name too. Its cards: project "${scope}".`);
    expect(resolveScope(db, 'alpha-game-999')).toBeNull();
    expect(resolveScope(db, `alpha-game-${roots[1]!.projectId}`)).toBeNull();
    expect(resolveScope(db, `beta-game-${again.id}`)).toBeNull();
  });

  it("a project called like another one's scope is not mistaken for it", () => {
    // The first "Yard" has the number two in every way: "Yard 2" is somebody else's name.
    const store = new Store(db);
    const make = (name: string) => {
      const dir = path.join(tmp, `p-${name.replace(' ', '-').toLowerCase()}-${roots.length}`);
      put(dir, 'plan.md', `# Plan of ${name}`);
      return { name, projectId: store.addProject(dir, name).id, dir };
    };
    const yard = make('Yard');
    const other = make(`Yard ${yard.projectId}`);
    const slug = `yard-${yard.projectId}`;
    const rootOf = (p: typeof yard, scope: string) => ({ ...p, scope });
    roots = [roots[0]!, rootOf(other, slug)];
    index.scan();
    expect(resolveScope(db, 'Yard')).toBe('yard');
    expect(brainGetIndexTool(db, { project: 'Yard' }, NOW)).toContain('Yard: no cards yet.');
    expect(brainSearchTool(db, { query: 'plan', project: 'Yard' }, NOW)).toContain('No card matches');
    for (const name of [slug, other.name]) expect(resolveScope(db, name)).toBe(slug);
    roots = [roots[0]!, rootOf(yard, 'yard'), rootOf(other, slug)];
    index.scan();
    for (const name of ['Yard', other.name])
      expect(brainGetIndexTool(db, { project: name }, NOW)).not.toContain('Another project');
    // The other way round: a second "Yard" has the scope that a third project's name reads like.
    const second = make('Yard');
    const third = make(`Yard ${second.projectId}`);
    const [scope2, scope3] = [`yard-${second.projectId}`, `yard-${second.projectId}-${third.projectId}`];
    // It has no notes yet: it is not told the second one's.
    roots = [roots[0]!, rootOf(yard, 'yard'), rootOf(second, scope2)];
    index.scan();
    expect(resolveScope(db, third.name)).toBe(scope3);
    expect(brainGetIndexTool(db, { project: third.name }, NOW)).toContain('no cards yet');
    expect(brainSearchTool(db, { query: 'plan', project: third.name }, NOW)).toContain('No card matches');
    roots = [roots[0]!, rootOf(yard, 'yard'), rootOf(second, scope2), rootOf(third, scope3)];
    index.scan();
    expect(resolveScope(db, 'Yard')).toBe('yard');
    expect(resolveScope(db, scope2)).toBe(scope2);
    expect(resolveScope(db, third.name)).toBe(scope3);
    expect(brainGetIndexTool(db, { project: 'Yard' }, NOW)).toContain(`Its cards: project "${scope2}".`);
  });

  it('offers no folder the index skips, and takes no note there', () => {
    const alpha = roots[1]!.dir;
    put(alpha, 'build/notes.md', '# Built');
    mkdirSync(path.join(alpha, 'docs/dist'));
    index.scan();
    const d = { roots: () => roots, denied };
    expect(cardFolders(d, 'alpha-game')).toEqual(['docs']);
    const props = { type: 'note', domain: '', status: '', lastVerified: null, reviewCycleDays: null } as const;
    for (const folder of ['build', 'docs/dist'])
      expect(() => createCardFile(d, { scope: 'alpha-game', folder, title: 'Rule', props, body: 'x' })).toThrow(
        /aren't read/,
      );
    expect(existsSync(path.join(alpha, 'build/rule.md'))).toBe(false);
    // Named by its path it stays out too, like in a whole reading.
    index.scan(new Map([['alpha-game', new Set(['build/notes.md', 'build', 'docs/shop.md'])]]));
    expect(listCards(db, { scope: 'alpha-game' }, NOW).cards.map((c) => c.path)).not.toContain('build/notes.md');
  });

  it('knows a folder by the name it has on disk, whatever capitals it was given', () => {
    const alpha = roots[1]!.dir;
    for (const dir of ['build', 'library']) mkdirSync(path.join(alpha, dir));
    const d = { roots: () => roots, denied };
    const props = { type: 'note', domain: '', status: '', lastVerified: null, reviewCycleDays: null } as const;
    const make = (folder: string) =>
      createCardFile(d, { scope: 'alpha-game', folder, title: 'Rule', props, body: 'x' });
    // Where capitals don't count (Windows, macOS), these are the folders that are there already.
    if (existsSync(path.join(alpha, 'BUILD'))) {
      expect(() => make('Build')).toThrow(/"build" folder aren't read/);
      expect(() => make('BUILD/deep')).toThrow(/aren't read/);
      expect(existsSync(path.join(alpha, 'build/rule.md'))).toBe(false);
      // A game engine keeps its cache in "Library"; this one is "library".
      // The card goes by that name from the start: read by its path alone, as the app does, it is found.
      const rel = make('Library');
      expect(rel).toBe('library/rule.md');
      index.scan(new Map([['alpha-game', new Set([rel])]]));
      expect(listCards(db, { scope: 'alpha-game' }, NOW).cards.map((c) => c.path)).toContain(rel);
    }
    expect(() => make('new/build')).toThrow(/aren't read/);
    expect(existsSync(path.join(alpha, 'new'))).toBe(false);
    expect(make('')).toBe('rule.md');
    expect(make('docs/rules')).toBe('docs/rules/rule.md');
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
