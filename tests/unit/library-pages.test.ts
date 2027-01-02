// What the Library's pages work out by themselves: the search, a guide's parts, the memory files, the skills by job,
// a schedule from a sentence, and when it runs across a clock change.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { bundledKnowledge } from '../../electron/knowledge/catalog';
import { knowledgeFor } from '../../electron/knowledge/retrieve';
import {
  ABOUT_ME_TEMPLATE,
  MEMORY_MAX_CHARS,
  memoryPreamble,
  readMemory,
  RULES_TEMPLATE,
} from '../../electron/vault/memory';
import { nextRun } from '../../electron/chat/schedules';
import type { KnowledgeGraph, SkillCardUse } from '../../electron/shared/types';
import { bestOf, matchRank, mistakes } from '../../src/pages/library/match';
import { MEMORY_MAX, countRules, joinMemory, openMemory, splitMemory } from '../../src/pages/library/memoryText';
import { jobOf, jobsOf } from '../../src/pages/library/skillJobs';
import { guideParts, sectionsIn } from '../../src/pages/guides/guideParts';
import { inWords, modeFor, nextWords, projectNamed } from '../../src/pages/schedules/scheduleDraft';
import { projectThisWeek } from '../../src/brain/brainSearch';

describe('the Library search', () => {
  it('finds every word, in any order, the name before the rest', () => {
    const list = [
      { n: 'Store pictures', r: 'for a release' },
      { n: 'Release notes', r: 'what is new, in plain words' },
      { n: 'Fix a bug', r: 'find the cause' },
    ];
    const find = (q: string) => bestOf(list, q, (x) => ({ name: x.n, rest: x.r })).map((x) => x.n);
    expect(find('release')).toEqual(['Release notes', 'Store pictures']);
    expect(find('notes release')).toEqual(['Release notes']);
    expect(find('bug store')).toEqual([]);
    expect(find('   ')).toEqual([]);
  });

  it('forgives a typing mistake in a longer word, never in a short one', () => {
    expect(matchRank('relaese', 'Release notes')).not.toBeNull();
    expect(matchRank('relase not', 'Release notes')).not.toBeNull();
    expect(matchRank('acessibility', 'Accessibility check')).not.toBeNull();
    expect(matchRank('accessibilty ch', 'Accessibility check')).not.toBeNull();
    expect(matchRank('bag', 'Fix a bug')).toBeNull();
    expect(matchRank('elephant', 'Release notes')).toBeNull();
    // A word spelled right comes before one that only looks like it.
    expect(matchRank('tests', 'Write tests')!).toBeLessThan(matchRank('tests', 'Write texts')!);
  });

  it('counts a swap of two letters as one mistake, and stops when there are too many', () => {
    expect(mistakes('form', 'from', 2)).toBe(1);
    expect(mistakes('kitten', 'sitting', 2)).toBe(3);
    expect(mistakes('a', 'abcdef', 2)).toBe(3);
  });
});

describe('a guide in its parts', () => {
  it('puts each section under its question, and a "##" in code is no heading', () => {
    const { intro, parts } = guideParts(
      [
        'Before.',
        '## Decision',
        'Do it.',
        '```sh',
        '## not a heading',
        '```',
        '## Worked example',
        'Like so.',
        '## On Android',
        'Mind this.',
        '## Checks',
        'Look.',
        '## Failure modes',
        'It broke.',
        '## Recovery',
        'Undo.',
      ].join('\n'),
    );
    expect(intro).toBe('Before.');
    expect(parts.map((p) => [p.id, p.sections.map((s) => s.title)])).toEqual([
      ['do', ['']],
      ['example', ['']],
      ['check', ['']],
      ['stuck', ['Failure modes', 'Recovery']],
      ['more', ['On Android']],
    ]);
    expect(parts[0]!.sections[0]!.text).toContain('## not a heading');
  });

  it('loses no line of any guide, and every guide says what to do', () => {
    const without: string[] = [];
    for (const e of bundledKnowledge().entries.values()) {
      const { intro, parts } = guideParts(e.body);
      const shown = [intro, ...parts.flatMap((p) => p.sections.map((s) => s.text))]
        .join('\n')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .sort();
      const titles = sectionsIn(e.body).sections.map((s) => s.title);
      const whole = e.body
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      // Only the headings are gone: each is said by its part or stands above its section.
      expect(whole.length - shown.length, e.id).toBe(titles.length);
      for (const t of titles) whole.splice(whole.indexOf(`## ${t}`), 1);
      expect(shown, e.id).toEqual(whole.sort());
      if (!parts.some((p) => p.id === 'do')) without.push(e.id);
    }
    expect(without).toEqual([]);
  });

  it('a long guide read in pages is the whole guide again', () => {
    const plain = (s: string) => s.replace(/\n\s*\n/g, '\n\n').trim();
    let long = 0;
    for (const e of bundledKnowledge().entries.values()) {
      const pages: string[] = [];
      for (let ref: string | null = e.id; ref !== null; ) {
        const got: { body: string; next: string | null } = knowledgeFor({ allowRoblox: true }).read({ ids: [ref] })
          .entries[0]!;
        pages.push(got.body);
        ref = got.next;
      }
      if (pages.length > 1) long++;
      expect(plain(pages.join('\n\n')), e.id).toBe(plain(e.body));
    }
    expect(long).toBeGreaterThan(0);
  });

  it('a guide that is read says its short answer', () => {
    const read = knowledgeFor().read({ ids: ['web/accessibility/touch-targets'] }).entries[0]!;
    expect(read.summary.length).toBeGreaterThan(20);
    expect(read.summary).toBe(bundledKnowledge().entries.get('web/accessibility/touch-targets')!.summary);
  });
});

describe('words that were written into the hint', () => {
  const old = (s: string) => s.replace('Nightport never', 'Switchboard never');
  /** What an AI is sent at the start of a chat, with this in the file. */
  const sent = (file: 'about-me' | 'rules', raw: string) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'np-memory-'));
    try {
      mkdirSync(path.join(root, 'memory'));
      writeFileSync(path.join(root, 'memory', `${file}.md`), raw);
      return memoryPreamble(readMemory(root), []);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  };
  const inside = (hint: string, words: string) => hint.replace('-->', `${words}\n-->`);

  it.each([
    ['about-me', ABOUT_ME_TEMPLATE],
    ['rules', RULES_TEMPLATE],
    ['about-me', old(ABOUT_ME_TEMPLATE)],
    ['rules', old(RULES_TEMPLATE)],
    // As it was written before 2.0.
    ['about-me', ABOUT_ME_TEMPLATE.replace('ChatGPT', 'Codex')],
    ['about-me', ABOUT_ME_TEMPLATE.replaceAll('\n', '\r\n')],
  ] as const)('%s: come out of it, and reach the AI after Save', (file, hint) => {
    for (const raw of [
      inside(hint, 'I build small boats.\n\n- Short answers'),
      hint.replace('models never see it.', 'models never see it. I build small boats.\n\n- Short answers'),
      hint.replace('<!--', '<!-- I build small boats.\n\n- Short answers'),
    ]) {
      expect(sent(file, raw)).not.toContain('small boats');
      const open = openMemory(raw);
      expect(open.moved).toBe(true);
      expect(open.text).toBe('I build small boats.\n\n- Short answers');
      const saved = joinMemory(open.head, open.text);
      expect(sent(file, saved)).toContain('I build small boats.\n\n- Short answers');
      // The hint is whole again, and there is nothing more to take out of it.
      expect(openMemory(saved)).toMatchObject({ moved: false });
      for (const line of hint.split(/\r?\n/).filter((l) => l && !/^(<!--|-->)$/.test(l))) expect(saved).toContain(line);
    }
  });

  it('stand before what is under the hint, and nothing else in the file changes', () => {
    const top = '---\ntype: memory\n---\n<!-- my own secret remark -->\n';
    const raw = `${top}${inside(ABOUT_ME_TEMPLATE, 'I build small boats.')}\nShort answers.\n`;
    const open = openMemory(raw);
    expect(open.text).toBe('I build small boats.\n\nShort answers.');
    expect(open.head.startsWith(top)).toBe(true);
    expect(joinMemory(open.head, open.text)).toBe(
      `${top}${ABOUT_ME_TEMPLATE}\nI build small boats.\n\nShort answers.\n`,
    );
  });

  it('leaves a hint nobody wrote in, and a remark of my own, as they are', () => {
    for (const raw of [
      ABOUT_ME_TEMPLATE,
      old(RULES_TEMPLATE),
      `${RULES_TEMPLATE}- Never push\n`,
      '<!-- mine -->\nMe\n',
      '',
    ])
      expect(openMemory(raw)).toEqual({ ...splitMemory(raw), moved: false });
  });
});

describe('About you and Your rules', () => {
  it('keeps what the file begins with, byte for byte', () => {
    for (const head of [ABOUT_ME_TEMPLATE, RULES_TEMPLATE, `---\ntype: memory\n---\n${RULES_TEMPLATE}\n`, '']) {
      const raw = `${head}- Never push\n- Ask first\n`;
      const { head: kept, text } = splitMemory(raw);
      expect(kept + text).toBe(raw);
      expect(text).toBe('- Never push\n- Ask first\n');
      expect(joinMemory(kept, '- Only this')).toBe(`${head}- Only this\n`);
      expect(splitMemory(joinMemory(kept, '')).text).toBe('');
    }
    expect(splitMemory(ABOUT_ME_TEMPLATE)).toEqual({ head: ABOUT_ME_TEMPLATE, text: '' });
  });

  it('a file with Windows line ends and one without a hint', () => {
    const raw = '---\r\na: 1\r\n---\r\n\r\n<!-- hint -->\r\nHello\r\n';
    expect(splitMemory(raw).text).toBe('Hello\r\n');
    expect(splitMemory('Just me').text).toBe('Just me');
    // A line in the text that looks like the end of properties isn't one.
    expect(splitMemory('Me\n---\nMore').head).toBe('');
  });

  it('counts rules: list items, or lines without a list; no headings', () => {
    expect(countRules('')).toBe(0);
    expect(countRules('# Rules\n- One\n- Two\n  more of two\n\n## More\n1. Three\n')).toBe(3);
    expect(countRules('Never push\nAsk first\n')).toBe(2);
    expect(countRules('<!-- - not this -->\n- One')).toBe(1);
  });

  it('warns at the length an AI gets', () => expect(MEMORY_MAX).toBe(MEMORY_MAX_CHARS));
});

describe('skills by job', () => {
  const card = (name: string, group: SkillCardUse['group'], source: SkillCardUse['source'] = 'nightport') =>
    ({ name, group, source }) as SkillCardUse;
  it('has the ones about words together, and mine apart', () => {
    expect(jobOf(card('release-notes', 'Ship'))).toBe('write');
    expect(jobOf(card('release-readiness', 'Ship'))).toBe('ship');
    expect(jobOf(card('secret-check', 'Check'))).toBe('test');
    expect(jobOf(card('release-notes', 'Yours', 'yours'))).toBe('mine');
    expect(jobsOf([card('a', 'Yours', 'yours'), card('b', 'Build'), card('c', 'Build')])).toMatchObject([
      { id: 'build', count: 2 },
      { id: 'mine', count: 1 },
    ]);
  });
});

describe('a schedule from a sentence', () => {
  it('finds the project it names, the longest name first', () => {
    const projects = [{ name: 'Harbor' }, { name: 'Harbor Game' }, { name: '...' }];
    expect(projectNamed('build harbor game and tell me', projects)?.name).toBe('Harbor Game');
    expect(projectNamed('build Harbor, then stop', projects)?.name).toBe('Harbor');
    expect(projectNamed('build harbors', projects)).toBeUndefined();
  });

  it('only Claude can be held to reading', () => {
    expect(modeFor('claude', false, 'auto')).toBe('plan');
    expect(modeFor('claude', true, 'default')).toBe('default');
    expect(modeFor('codex', false, 'default')).toBe('default');
    expect(modeFor('gemini', false, 'auto')).toBe('auto');
  });

  it('says how long until it is due', () => {
    expect(inWords(0, 5)).toBe('due now');
    expect(inWords(60_000, 0)).toBe('in 1 minute');
    expect(inWords(3 * 3_600_000, 0)).toBe('in 3 hours');
  });
});

describe('a schedule across a clock change', () => {
  const was = process.env.TZ;
  afterEach(() => {
    if (was === undefined) delete process.env.TZ;
    else process.env.TZ = was;
  });
  const in9 = { every: 'day' as const, hour: 9, minute: 0 };
  /** The next runs, one after the other, in UTC. */
  const runs = (c: Parameters<typeof nextRun>[0], from: string, n: number) => {
    const out: string[] = [];
    for (let at = new Date(from); out.length < n; ) {
      at = nextRun(c, at);
      out.push(at.toISOString().slice(0, 16));
    }
    return out;
  };

  it('stays at 9:00 by the clock on the wall, in spring and in autumn', () => {
    process.env.TZ = 'Europe/Berlin';
    // The clock went forward on 28 March 2027 and back on 31 October 2027.
    expect(new Date('2027-03-28T12:00:00Z').getHours()).toBe(14);
    expect(runs(in9, '2027-03-26T12:00:00Z', 3)).toEqual(['2027-03-27T08:00', '2027-03-28T07:00', '2027-03-29T07:00']);
    expect(runs(in9, '2027-10-29T12:00:00Z', 3)).toEqual(['2027-10-30T07:00', '2027-10-31T08:00', '2027-11-01T08:00']);
  });

  it('runs once on the day whose 2:30 is missing, and once on the day that has it twice', () => {
    process.env.TZ = 'Europe/Berlin';
    const early = { every: 'day' as const, hour: 2, minute: 30 };
    const days = (list: string[]) => list.map((t) => t.slice(0, 10));
    const spring = runs(early, '2027-03-27T00:00:00Z', 3);
    expect(spring).toEqual(['2027-03-27T01:30', '2027-03-28T01:30', '2027-03-29T00:30']);
    const autumn = runs(early, '2027-10-30T12:00:00Z', 3);
    expect(new Set(days(autumn)).size).toBe(3);
  });

  it('the page says the time again only on the day it is another one', () => {
    process.env.TZ = 'Europe/Berlin';
    const now = new Date('2027-03-27T12:00:00Z').getTime();
    const nine = nextRun(in9, new Date(now)).getTime();
    expect(nextWords(nine, in9, now)).toBe('Tomorrow');
    const early = { every: 'day' as const, hour: 2, minute: 30 };
    expect(nextWords(nextRun(early, new Date(now)).getTime(), early, now)).toBe('Tomorrow at 3:30 AM');
    expect(nextWords(now + 7 * 86_400_000, in9, now)).toMatch(/^Sat, Apr 3 at /);
  });

  it('a weekly and a monthly one keep their day and time', () => {
    process.env.TZ = 'America/New_York';
    const sunday = { every: 'week' as const, hour: 9, minute: 0, weekday: 0 };
    // 14 March 2027 is the Sunday the clock goes forward.
    expect(runs(sunday, '2027-03-08T12:00:00Z', 2)).toEqual(['2027-03-14T13:00', '2027-03-21T13:00']);
    const monthly = { every: 'month' as const, hour: 9, minute: 0, day: 1 };
    expect(runs(monthly, '2027-02-20T12:00:00Z', 2)).toEqual(['2027-03-01T14:00', '2027-04-01T13:00']);
  });
});

describe("a project's numbers on the map", () => {
  it('counts its chats and notes, and the files that changed in the last seven days', () => {
    const now = Date.UTC(2026, 11, 31);
    const day = 86_400_000;
    const node = (id: string, type: string, time: number, project = 1) =>
      ({ id, type, label: id, time, project }) as unknown as KnowledgeGraph['nodes'][number];
    const graph = {
      nodes: [
        node('p1', 'project', now),
        node('c1', 'chat', now),
        node('n1', 'note', now - 90 * day),
        node('f1', 'file', now - 2 * day),
        node('f2', 'file', now - 9 * day),
        node('c2', 'chat', now, 2),
      ],
      edges: [],
    } as unknown as KnowledgeGraph;
    expect(projectThisWeek(graph, graph.nodes[0]!, now)).toEqual({ chats: 1, notes: 1, files: 1 });
  });
});
