import { describe, expect, it } from 'vitest';
import { BLOCK, foldQuery, foldText, placesOf, plainOf } from '../../electron/shared/find-text';

const found = (text: string, query: string) => {
  const folded = foldText(text);
  return placesOf(folded, foldQuery(query)).map((p) => text.slice(p.from, p.to));
};

describe('how Ctrl+F compares text', () => {
  it('ignores big and small letters, and finds letters inside a word', () => {
    expect(found('The Fog Gate; unfoggy', 'fog')).toEqual(['Fog', 'fog']);
    expect(found('OpenSSH', 'nss')).toEqual(['nSS']);
  });

  it('reads curly quotes as straight ones, both ways', () => {
    expect(found('It\u2019s \u201cdone\u201d', 'it\'s "done"')).toEqual(['It\u2019s \u201cdone\u201d']);
    expect(found("it's", 'it\u2019s')).toEqual(["it's"]);
  });

  it('reads any run of spaces and line breaks as one space', () => {
    expect(found('fog  \n gate, fog\u00a0gate', 'fog   gate')).toEqual(['fog  \n gate', 'fog\u00a0gate']);
    expect(foldQuery('  fog   gate ')).toBe('fog gate');
  });

  it('never makes a text longer or shorter, so a place in one is the same in the other', () => {
    for (const text of ['\u0130stanbul fog', 'STRASSE stra\u00dfe', 'a\r\nb\tc', '\ud83d\ude00 Fog'])
      expect(foldText(text)).toHaveLength(text.length);
    expect(found('\u0130stanbul Fog', 'fog')).toEqual(['Fog']);
  });

  it('takes what I typed as it stands, not as a pattern', () => {
    expect(found('a.b (c) [d] a+b \\ $&', 'a.b (c) [d]')).toEqual(['a.b (c) [d]']);
    expect(found('axb', 'a.b')).toEqual([]);
    expect(found('cost $& more \\ x', '$& more \\ x')).toEqual(['$& more \\ x']);
    expect(placesOf('abc', '')).toEqual([]);
  });

  it('does not match across two blocks', () => {
    expect(found(`fog${BLOCK}gate`, 'fog gate')).toEqual([]);
  });

  it('counts matches that follow each other once each', () => {
    expect(found('aaaa', 'aa')).toHaveLength(2);
  });
});

describe('Markdown as it reads on the page', () => {
  const count = (md: string, query: string) => placesOf(foldText(plainOf(md)), foldQuery(query)).length;

  it('leaves out the marks of bold, italics, code and links', () => {
    expect(count('The **fog** *gate* waits', 'fog gate waits')).toBe(1);
    expect(count('See `world/rooms.ts` now', 'see world/rooms.ts now')).toBe(1);
    expect(count('Read [the plan](https://example.com/plan) first', 'the plan first')).toBe(1);
    expect(count('Read [the plan](https://example.com/plan) first', 'example.com')).toBe(0);
    expect(count('~~old~~ new', 'old new')).toBe(1);
  });

  it('keeps names and sums that only look like marks', () => {
    expect(count('call snake_case_name and __init__ in `__init__`', 'snake_case_name')).toBe(1);
    expect(count('in `__init__` here', '__init__ here')).toBe(1);
    expect(count('2 * 3 * 4', '2 * 3 * 4')).toBe(1);
  });

  it('takes a mark without its partner for the letter it is', () => {
    expect(count('fix __dirname in *.ts please', '__dirname in *.ts')).toBe(1);
    expect(count('look at _next and _count', '_next and _count')).toBe(1);
    expect(count('**Fix**: the gate', 'fix: the gate')).toBe(1);
    expect(count('`src/App.tsx`:42 and (`npm test`)', 'app.tsx:42 and (npm test)')).toBe(1);
    expect(count('**the `fog` gate** waits', 'the fog gate waits')).toBe(1);
    expect(count('`**` is bold and `*` is not', '** is bold and * is not')).toBe(1);
  });

  it('starts a new block at a heading, a list item, a table cell and an empty line', () => {
    expect(count('# Fog\ngate', 'fog gate')).toBe(0);
    expect(count('- fog\n- gate', 'fog gate')).toBe(0);
    expect(count('| fog | gate |\n| --- | --- |', 'fog gate')).toBe(0);
    expect(count('| fog | gate |\n| --- | --- |', '---')).toBe(0);
    expect(count('fog\n\ngate', 'fog gate')).toBe(0);
    expect(count('fog\ngate', 'fog gate')).toBe(1);
  });

  it('keeps code as it is written', () => {
    const md = '```ts\nconst a = b * c; // **not bold**\n# not a heading\n```\nafter';
    expect(count(md, '**not bold**')).toBe(1);
    expect(count(md, '# not a heading')).toBe(1);
    expect(count(md, '```')).toBe(0);
    expect(count(md, 'after')).toBe(1);
  });

  it('one endless line full of marks holds nothing up', () => {
    const line = '*a '.repeat(100_000);
    const start = performance.now();
    expect(plainOf(line)).toBe(`${line}\n`);
    // Under half a second here. Looking for each mark's partner to the end of the line grows with its square.
    expect(performance.now() - start).toBeLessThan(5000);
  });
});
