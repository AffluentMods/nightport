// The guides of electron/knowledge/packs/web-19.json: first run, states, risky actions, simple and expert, columns,
// printing, right to left, shared text, system settings, contrast and red flashes. Their JavaScript is taken out of the
// pack as it stands there and run here. tests/qa/kn19-web/check-browser.mjs uses the pages in a real browser, by hand.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { bundledKnowledge } from '../../electron/knowledge/catalog';
import { READ_MAX_CHARS, searchKnowledge } from '../../electron/knowledge/retrieve';
import { checkEntry } from '../../electron/knowledge/schema';

const ROOT = path.join(import.meta.dirname, '../..');
const PACKS = path.join(ROOT, 'electron/knowledge/packs');
const LAB = path.join(ROOT, 'tests/qa/kn19-web');

// The everyday words of these guides, for as long as they aren't in asked.ts. The public source has no tests/qa.
vi.mock('../../electron/knowledge/asked', async (original) => {
  const { ASKED } = await original<{ ASKED: Record<string, string> }>();
  const file = path.join(import.meta.dirname, '../qa/kn19-web/asked.json');
  const words = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>) : {};
  return { ASKED: { ...words, ...ASKED } };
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
// The examples are plain JavaScript, so their functions come without types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Code = any;
const readPack = (file: string) => JSON.parse(readFileSync(path.join(PACKS, file), 'utf8')) as Entry[];
const entries = readPack('web-19.json');
const { cases } = (await import(
  /* @vite-ignore */ pathToFileURL(path.join(import.meta.dirname, 'knowledge/web-19/cases.mjs')).href
)) as { cases: Record<string, { run: (code: Code) => unknown; breaks: [string, string][] }> };
const jsOf = (e: Entry) => [...e.body.matchAll(/^```js\n([\s\S]*?)^```$/gm)].map((m) => m[1]!).join('\n');
const asModule = (js: string) =>
  import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(js).toString('base64')}`) as Promise<Code>;

describe('the pack', () => {
  it('has ten guides in the agreed format', () => {
    const bad: string[] = [];
    for (const e of entries) {
      const say = (what: string) => bad.push(`${e.id}: ${what}`);
      if (Object.keys(e).join() !== 'id,title,summary,when,keywords,body,sources,reviewed,evidence') say('fields');
      const { problems } = checkEntry(e, e.id);
      if (problems.length) say(JSON.stringify(problems));
      if (e.keywords.length < 8 || new Set(e.keywords).size !== e.keywords.length) say('keywords');
      if (e.sources.length < 4 || e.sources.some((s) => !s.startsWith('https://'))) say('sources');
      const parts = Object.fromEntries(
        e.body
          .replace(/^```[\s\S]*?^```$/gm, '')
          .split(/^## /m)
          .slice(1)
          .map((p) => [p.slice(0, p.indexOf('\n')), p]),
      );
      if (Object.keys(parts).join() !== 'Decision,Alternatives,Worked example,The page,Failure modes,Checks,Limits')
        say(`parts ${Object.keys(parts)}`);
      const faults = parts['Failure modes']!.match(/^- .*$/gm) ?? [];
      if (faults.length < 4) say('too few failure modes');
      for (const f of faults)
        if (!/^- \*\*Symptom:\*\* .+ \*\*Cause:\*\* .+ \*\*Fix:\*\* .+/.test(f)) say(`not symptom, cause, fix: ${f}`);
      const checks = parts['Checks']!.match(/^- .*$/gm) ?? [];
      if (!checks.at(-1)?.includes('tests/unit/knowledge-web-19.test.ts')) say('proof');
      if (checks.length < 5) say('too few checks');
      for (const c of checks) if (!/\d/.test(c)) say(`a check without a number: ${c}`);
      if (e.body.length > READ_MAX_CHARS) say(`${e.body.length} characters`);
      const words = [e.title, e.summary, e.when, e.body, ...e.keywords, ...e.sources].join('\n');
      if (/[\u2013\u2014]/.test(words)) say('a long dash');
      if (/\b[A-Z]:[\\/]|\/home\/|\/Users\//.test(words)) say('a path');
      if (e.evidence !== 'tested') say('evidence');
    }
    expect(bad).toEqual([]);
    expect(entries.map((e) => e.id).sort()).toEqual(Object.keys(cases).sort());
    expect(entries).toHaveLength(10);
  });

  it('says nothing twice, and the guides it points to are there', () => {
    const runs = (e: Entry) => {
      const words = e.body
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/^- Proof.*$/gm, ' ')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean);
      return new Set(words.slice(8).map((_, i) => words.slice(i, i + 9).join(' ')));
    };
    const others = readdirSync(PACKS)
      .filter((f) => f.endsWith('.json') && f !== 'web-19.json')
      .flatMap(readPack);
    const seen = new Map<string, string>();
    for (const e of others) for (const r of runs(e)) seen.set(r, e.id);
    const twice: string[] = [];
    for (const e of entries)
      for (const r of runs(e)) {
        if (seen.has(r)) twice.push(`${e.id} and ${seen.get(r)}: ${r}`);
        seen.set(r, e.id);
      }
    expect(twice).toEqual([]);
    const ids = new Set([...others, ...entries].map((e) => e.id));
    expect(ids.size).toBe(others.length + entries.length);
    const named = entries.flatMap((e) => [...e.body.matchAll(/`([a-z-]+\/[a-z-]+\/[a-z-]+)`/g)].map((m) => m[1]!));
    expect(named.filter((id) => !ids.has(id))).toEqual([]);
  });

  it.skipIf(!existsSync(LAB))('is what the entries make', () => {
    const made = spawnSync(process.execPath, [path.join(LAB, 'build.mjs'), '--check'], { encoding: 'utf8' });
    expect(made.stderr + made.stdout).toContain('up to date');
  });
});

describe('the examples', () => {
  it.each(entries.map((e) => [e.id, e] as const))('%s', { timeout: 120_000 }, async (id, entry) => {
    const { run, breaks } = cases[id]!;
    await run(await asModule(jsOf(entry)));
    // Each mistake put into the code has to be noticed, or the case tests nothing.
    expect(breaks.length).toBeGreaterThanOrEqual(5);
    const missed: string[] = [];
    for (const [from, to] of breaks) {
      expect(jsOf(entry).split(from), from).toHaveLength(2);
      const wrong = await asModule(jsOf(entry).replace(from, () => to));
      const noticed = await Promise.resolve(wrong)
        .then(run)
        .then(
          () => false,
          () => true,
        );
      if (!noticed) missed.push(`${from}  ->  ${to}`);
    }
    expect(missed).toEqual([]);
  });
});

/** Each guide: questions it has to answer first, and a neighbouring question that belongs to another guide. */
const QUESTIONS: Record<string, { own: string[]; near: string }> = {
  'web/onboarding/a-first-run-for-complete-beginners': {
    own: [
      'people who never used this open the app and do not know what to do first',
      'one question per screen in the setup wizard',
    ],
    near: 'how do I measure activation and time to first result',
  },
  'web/ui-states/offline-old-and-partly-there': {
    own: [
      'what should the screen show when there is no internet and the data is old',
      'every widget on my dashboard has its own spinner and error box',
    ],
    near: 'what to write on an empty screen when a filter finds nothing',
  },
  'web/risky-actions/undo-first-then-ask-well': {
    own: ['people click yes on are you sure without reading', 'undo or a confirmation dialog for delete'],
    near: 'group typing into one undo step',
  },
  'web/progressive-disclosure/simple-first-expert-within-reach': {
    own: [
      'simple mode and expert mode in the settings',
      'too many settings for beginners, where do I put the advanced ones',
    ],
    near: 'save settings so that an update does not lose them',
  },
  'web/data-grid/columns-people-arrange-themselves': {
    own: ['let people resize and freeze table columns and save the view', 'a saved view breaks when I add a column'],
    near: 'sort a table by two columns and keep equal rows in order',
  },
  'web/printing/long-tables-on-paper-and-pdf': {
    own: ['print a long table to pdf with headings on every page', 'page numbers when printing a web page'],
    near: 'export the filtered rows to a csv file for excel',
  },
  'web/data-grid/right-to-left-and-sideways-text': {
    own: [
      'right to left charts',
      'arrow keys go the wrong way in my arabic table',
      'vertical japanese text in a table',
    ],
    near: 'mirror icons and mixed hebrew and english text in a mobile app',
  },
  'web/collaboration/two-people-typing-in-one-text': {
    own: ['two people type in the same paragraph at once', 'how does a crdt merge text'],
    near: 'two people save the same record and one overwrites the other',
  },
  'web/system-preferences/follow-the-system-while-running': {
    own: ['follow the system dark mode while the app runs', 'buttons disappear in windows high contrast mode'],
    near: 'choose dark mode colours from a palette',
  },
  'web/contrast/contrast-and-red-flashes-measured': {
    own: ['does a red flashing warning break the seizure rule', 'calculate the contrast of two colours'],
    near: 'check a game trailer video for flashing frames',
  },
};

describe('finding them', () => {
  const catalog = bundledKnowledge();
  const first = (query: string, workspaces: 'web'[] = ['web']) =>
    searchKnowledge(catalog, { query }, { allowRoblox: false, workspaces }, new Date('2026-12-31T12:00:00Z')).hits[0]
      ?.id;

  it('has a question for each guide', () => {
    expect(Object.keys(QUESTIONS).sort()).toEqual(entries.map((e) => e.id).sort());
  });

  it.skipIf(!existsSync(LAB))('has the everyday words that asked.ts wants', () => {
    const asked = JSON.parse(readFileSync(path.join(LAB, 'asked.json'), 'utf8')) as Record<string, string>;
    expect(Object.keys(asked).sort()).toEqual(entries.map((e) => e.id).sort());
    for (const [id, words] of Object.entries(asked)) {
      expect(words.split(' ').length, id).toBeGreaterThanOrEqual(40);
      expect(words.split(' ').length, id).toBeLessThanOrEqual(75);
    }
  });

  it.skipIf(!existsSync(LAB))('puts each guide first for its own question, and not for a neighbour', () => {
    const wrong: string[] = [];
    for (const [id, { own, near }] of Object.entries(QUESTIONS)) {
      for (const q of own)
        for (const places of [['web'], []] as 'web'[][])
          if (first(q, places) !== id) wrong.push(`${q} [${places}]: ${first(q, places)} instead of ${id}`);
      if (first(near) === id || first(near, []) === id) wrong.push(`${near} lands on ${id}`);
    }
    expect(wrong).toEqual([]);
  });
});
