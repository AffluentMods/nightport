import { describe, expect, it } from 'vitest';
import { bundledKnowledge, type KnowledgeCatalog } from '../../electron/knowledge/catalog';
import { knowledgeAside } from '../../electron/knowledge/chat';
import type { KnowledgeEntry } from '../../electron/knowledge/schema';

const MAX = 1800;
const catalog = bundledKnowledge();
const real = [...catalog.entries.values()];

/** One made-up guide, asked about in the words of its title. */
function guide(body: string, more: Partial<KnowledgeEntry> = {}): string {
  const entry: KnowledgeEntry = {
    ...real.find((e) => e.id.startsWith('web/'))!,
    id: 'web/garden/pump',
    title: 'Repair a leaking garden pump valve',
    summary: 'Close the tap, then change the ring.',
    when: 'The garden pump valve is leaking.',
    keywords: ['pump', 'valve', 'garden'],
    body,
    ...more,
  };
  const only = { ...catalog, entries: new Map([[entry.id, entry]]) } as KnowledgeCatalog;
  const a = knowledgeAside(
    { allowRoblox: false },
    'my garden pump valve is leaking, how do I repair it',
    new Set(),
    only,
  );
  return bodyOf(a!.text);
}
const bodyOf = (text: string) =>
  text
    .split(/^When: .*$/m)[1]!
    .split(/^Sources:$/m)[0]!
    .trim();
const filler = (n: number, about = 'pump') =>
  Array.from({ length: n }, (_, i) => `Note ${i} on the ${about}: ${'plain words about it '.repeat(6).trim()}.`).join(
    '\n\n',
  );

describe('a guide for a chat without tools, in 1800 characters', () => {
  it('gives a short guide as it is, with no note', () => {
    const body = '## Decision\nClose the tap of the pump.\n\n## Checks\n- The valve is dry.';
    expect(guide(body)).toBe(body);
  });

  it('never ends in the middle of code: a block comes whole or not at all, and the note says so', () => {
    const code = `\`\`\`js\n${'const pumpValve = repair(garden);\n'.repeat(70)}\`\`\``;
    const got = guide(`## Decision\nClose the tap first.\n\n## Worked example\nThe leaking pump valve:\n\n${code}`);
    expect(got).toContain('Close the tap first.');
    expect(got).not.toContain('```');
    // Its announcement would promise what isn't there.
    expect(got).not.toContain('The leaking pump valve:');
    expect(got).toMatch(/\(Passages of a longer guide\. Its code is not here\. Left out: Worked example\.\)$/);
  });

  it('gives all blocks of a program or none', () => {
    const block = (n: number) =>
      `\`\`\`sql\n-- part ${n}: garden pump valve leaking\n${'SELECT 1;\n'.repeat(n * 45)}\`\`\``;
    const got = guide(`## Decision\nClose the tap.\n\n## Worked example\n${[1, 2, 3].map(block).join('\n\n')}`);
    expect(got).not.toContain('part 1');
  });

  it('keeps what the guide says nobody tried, wherever it stands', () => {
    for (const end of [
      '- Not tried: a frozen pump.',
      '- Proof: tests/unit/pump.test.ts runs it. Not tried: a frozen pump.',
      'Run in tests/unit/pump.test.ts.\nNot tried: a frozen pump.',
    ]) {
      const got = guide(`## Decision\nClose the tap.\n\n${filler(20)}\n\n## Checks\n${end}`);
      expect(got).toContain('Not tried: a frozen pump.');
      expect(got).not.toContain('pump.test.ts');
    }
  });

  it('never gives an advice without the sentence that limits it, nor a sentence without what it points at', () => {
    const got = guide(
      `## Decision\nClose the tap.\n\n${filler(8)}\n\nTo repair a leaking garden pump valve, open the housing.\n\n` +
        `Never do that while it is plugged in.\n\n${filler(8)}\n\n## Recovery\n1. Drain it.\n2. Wait.\n\nA leaking garden pump valve after step 2 needs a new ring.\n\n${filler(8)}`,
    );
    expect(got).toContain('open the housing.\n\nNever do that while it is plugged in.');
    expect(got).toContain('1. Drain it.\n2. Wait.\n\nA leaking garden pump valve after step 2');
  });

  it('leaves an advice out when its limit has no room, and a list its announcement when no point has', () => {
    const long = 'words that go on for a while '.repeat(62).trim();
    const got = guide(
      `## Decision\nClose the tap.\n\nTo repair a leaking garden pump valve, open the housing.\n\nNever do that while ${long}.\n\n` +
        `Ways to repair a leaking garden pump valve:\n\n- One: ${long}.\n- Two: ${long}.`,
    );
    expect(got).toContain('Close the tap.');
    expect(got).not.toContain('open the housing');
    expect(got).not.toContain('Ways to repair');
  });

  it("leaves out where the guide's own proof lies, however well it matches", () => {
    const got = guide(
      `## Decision\nClose the tap.\n\n${filler(20, 'roof')}\n\n## Checks\n- tests/unit/pump.test.ts repairs a leaking garden pump valve.`,
    );
    expect(got).not.toContain('pump.test.ts');
  });

  it('still says nothing on one shared word, or a second time in one chat', () => {
    const access = { allowRoblox: false };
    const ask = 'Pressing Enter while confirming a Japanese IME kanji candidate accidentally submits the chat message';
    const id = knowledgeAside(access, ask)!.id;
    expect(knowledgeAside(access, ask, new Set([id]))).toBeNull();
    for (const word of ['composition', 'pagination', 'idempotency', 'thanks'])
      expect(knowledgeAside(access, word), word).toBeNull();
  });

  const LONG = 'pressure '.repeat(230).trim();
  const F = '```';
  const NOTE = /\(.* of a longer guide\..*\)$/;

  it('keeps an unfinished block out even when the entire guide is short', () => {
    for (const mark of [F, '~~~']) {
      const body = '## Decision\nClose the tap.\n\n## Example\n' + mark + 'js\nrepair(valve);';
      expect(guide(body)).not.toContain(mark);
      expect(guide(body + '\n' + mark)).toBe(body + '\n' + mark);
    }
  });

  it('takes code inside a list item as a part of it, blank lines and all', () => {
    const item = (rest: string) =>
      `## Decision\nClose the tap.\n\n## Example\n- Repair the leaking garden pump valve.\n  ${F}js\n  const valve = 2;\n\n  ${rest}\n  ${F}`;
    const out = guide(item(LONG));
    expect(out).toContain('Close the tap.');
    expect(out).not.toContain(F);
    expect(out).not.toContain('const valve');
    expect(out).toContain('Its code is not here.');
    // The same with room for it, beside something that has none.
    const fits = guide(`${item('open(valve);')}\n- Paint it.\n\n${LONG}`);
    expect(fits).toContain(`${F}js\n  const valve = 2;\n\n  open(valve);\n  ${F}`);
    expect(fits).not.toContain('code is not here');
    expect(fits).toMatch(NOTE);
    // A block that opens on the item's own line, and one that never ends.
    expect(
      guide(`## Decision\nClose the tap.\n\n- ${F}js\n  repair(leaking, valve);\n\n  ${LONG}\n  ${F}`),
    ).not.toContain(F);
    expect(
      guide(`## Decision\nClose the tap.\n\n${LONG}\n\n- Repair the pump valve:\n  ${F}js\n  open(valve);`),
    ).not.toContain(F);
  });

  it('keeps a further paragraph with its list item, and a block that opens on the line of the item', () => {
    const point = (rest: string) =>
      `## Decision\nClose the tap.\n\n## Example\n- Repair the leaking garden pump valve.\n\n  Unplug it first, at ${rest}.`;
    expect(guide(point(LONG))).not.toContain('- Repair');
    expect(guide(`${point('the wall')}\n\n${LONG}`)).toContain('pump valve.\n\n  Unplug it first, at the wall.');
    const block = `- ${F}js\n  repair(leaking, garden, pump, valve);\n  ${F}`;
    expect(guide(`## Decision\nClose the tap.\n\n## Example\n${block}\n\n${LONG}`)).toContain(block);
  });

  it('keeps numbered steps together when blank lines, text or code stand between them', () => {
    for (const between of [
      '',
      'Look at the ring.\n\n',
      `${F}sh\nvalve --close\n${F}\n\n`,
      '   More on step one.\n\n',
    ]) {
      const steps = (last: string) =>
        `## Decision\nClose the tap.\n\n## Steps\n1. Repair the leaking garden pump valve.\n\n${between}2. ${last}`;
      const out = guide(steps(`${LONG} must first be zero.`));
      expect(out, between).toContain('Close the tap.');
      expect(out, between).not.toContain('1. Repair');
      expect(out, between).toMatch(NOTE);
      const fits = guide(`${steps('The pressure must first be zero.')}\n\n${LONG}`);
      expect(fits, between).toContain(
        `1. Repair the leaking garden pump valve.\n\n${between}2. The pressure must first be zero.`,
      );
    }
  });

  it('says it is a part when only the end is missing', () => {
    expect(guide(`## Decision\nRepair the pump.\n\n${LONG} must first be zero.`)).toBe(
      'In short: Close the tap, then change the ring.\n\n## Decision\n\nRepair the pump.\n\n(cut here)\n\n(Passages of a longer guide.)',
    );
  });

  it('stays in its room however long a summary, a heading or the only passage is', () => {
    const body = `## Decision\nRepair the pump.\n\n${LONG} must first be zero.`;
    expect(guide(body, { summary: LONG })).toBe(
      '## Decision\n\nRepair the pump.\n\n(cut here)\n\n(Passages of a longer guide.)',
    );
    const named = guide(
      `${body}\n\n${[1, 2, 3, 4, 5].map((n) => `## Part ${n} ${LONG}\nText.`).join('\n\n')}\n\n## Costs\nNone.`,
    );
    expect(named.length).toBeLessThanOrEqual(MAX);
    expect(named).toContain('Repair the pump.');
    const none = guide(`## Decision\n${LONG} ends.`, { summary: LONG });
    expect(none).toBe('(Only the title: no passage is short enough. Part of a longer guide. Left out: Decision.)');
  });

  it('holds for 3000 made-up guides', { timeout: 60_000 }, () => {
    let seed = 7;
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const some = () =>
      `${['Repair the leaking garden pump valve', 'But only when dry', 'Paint it', 'See step 1', 'The rules above help', 'Not tried: frost'][next(6)]} ${'word '.repeat([1, 8, 40, 150, 400][next(5)]!).trim()}`;
    const code = (pad: string) => `${pad}${F}js\n${pad}valve();\n\n${pad}${some()}\n${pad}${F}`;
    const part = () =>
      [
        () => `${some()}.`,
        () => `${some()}:`,
        () => code(''),
        () => `- ${some()}\n\n${code('  ')}\n\n- ${some()}`,
        () => `1. ${some()}\n\n   ${some()}\n\n2. ${some()}\n${code('   ')}\n3. ${some()}`,
        () => `| a | b |\n| --- | --- |\n| ${some()} | ${some()} |`,
      ][next(6)]!();
    for (let i = 0; i < 3000; i++) {
      const body = Array.from({ length: 2 + next(4) }, (_, s) =>
        [
          `## ${['Decision', 'Worked example', 'Checks', 'Recovery'][next(4)]} ${s}`,
          ...Array.from({ length: 1 + next(4) }, part),
        ].join('\n\n'),
      ).join('\n\n');
      if (body.length <= MAX) continue;
      const got = guide(body, next(3) ? {} : { summary: some().repeat(1 + next(3)) });
      expect(got.length, body).toBeLessThanOrEqual(MAX);
      expect((got.match(/^\s*```/gm) ?? []).length % 2, body).toBe(0);
      expect(got, body).toMatch(/ of a longer guide/);
      // Each step list is there as it stands in the guide, or not at all.
      for (const steps of body.matchAll(/^1\. [\s\S]*?^3\. .*$/gm))
        if (got.includes(steps[0].split('\n')[0]!) && !got.includes(steps[0]))
          expect(body.split(steps[0].split('\n')[0]!).length, body).toBeGreaterThan(2);
    }
  });

  it('marks each gap where it is and names the sections that are missing', () => {
    const got = guide(
      `## Decision\nClose the tap.\n\n${filler(20, 'roof')}\n\n## Alternatives\n${filler(3, 'roof')}\n\n## Failure modes\n- The leaking pump valve is new and the ring is old.`,
    );
    expect(got).toContain('Close the tap.');
    expect(got).toContain('(cut here)\n\n## Failure modes\n\n- The leaking pump valve is new');
    expect(got).toMatch(/Left out: Alternatives\.\)$/);
  });

  it('holds for every guide, asked for by its own title', { timeout: 60_000 }, () => {
    let excerpts = 0;
    for (const e of real) {
      for (const text of [e.title, e.when]) {
        const a = knowledgeAside({ allowRoblox: true }, text);
        if (!a) continue;
        const from = catalog.entries.get(a.id)!.body;
        const got = bodyOf(a.text);
        const say = `${a.id} for "${text}"`;
        expect(got.length, say).toBeLessThanOrEqual(MAX);
        if (from.length <= MAX) {
          expect(got, say).toBe(from.trim());
          continue;
        }
        excerpts++;
        expect(got, say).toMatch(/^(?:In short: |#)/);
        // A section that leaves no room for the note is named in the title instead.
        if (!/of a longer guide.*\)$/.test(got)) {
          const section = /^# .*: (.+)$/m.exec(a.text)?.[1];
          expect(section, say).toBeTruthy();
          expect(got.length, say).toBeGreaterThan(MAX - 60);
          expect(from, say).toContain(got);
          continue;
        }
        expect((got.match(/^\s*```/gm) ?? []).length % 2, say).toBe(0);
        // No heading with nothing under it, and every line is one of the guide's own.
        expect(got, say).not.toMatch(/^#+ .*\n+(?:\(cut here\)\n+)?(?:#+ |\(Passages|\(One part)/m);
        const lines = new Set(from.split('\n').map((l) => l.trim()));
        for (const line of got.split('\n').map((l) => l.trim())) {
          if (!line || line === '(cut here)' || /^\((?:Passages|One part) of|^In short: /.test(line)) continue;
          expect(lines.has(line) || /^(?:- )?(?:Not |No )/.test(line), `${say}: ${line}`).toBe(true);
        }
      }
    }
    expect(excerpts).toBeGreaterThan(400);
  });

  it('is quick enough to stand before each message', () => {
    const long = real.toSorted((a, b) => b.body.length - a.body.length)[0]!;
    knowledgeAside({ allowRoblox: true }, long.title);
    const start = performance.now();
    for (let i = 0; i < 10; i++) knowledgeAside({ allowRoblox: true }, long.title);
    expect((performance.now() - start) / 10).toBeLessThan(250);
  });
});
