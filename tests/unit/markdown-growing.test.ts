// A reply that is still being written is drawn in pieces, and only the last one is read again with each word. What
// it looks like must be what the whole of it looks like.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/api', () => ({ api: {}, unwrap: <T>(p: T) => p }));
import { Blocks, finish, type Finished, grown, GrowingMarkdown, Markdown } from '../../src/components/Markdown';

const html = (text: string, last?: { at: number }) =>
  renderToStaticMarkup(createElement(Blocks, last ? { text, last } : { text }));
/** Between two blocks there is a line break when they were read together: no difference on the page. */
const flat = (s: string) => s.replace(/>\n+/g, '>').replace(/\n+</g, '<').trim();

/** Writes a text a few characters at a time, as GrowingMarkdown is given it. */
function written(text: string, step: number): { done: Finished; rest: string; longest: number } {
  let done: Finished = { pieces: [], text: '' };
  let longest = 0;
  for (let n = step; ; n += step) {
    const now = text.slice(0, n);
    const rest = now.slice(done.text.length);
    const last = { at: 0 };
    html(rest, last);
    longest = Math.max(longest, rest.length);
    done = finish(done, rest, last.at);
    if (n >= text.length) return { done, rest: now.slice(done.text.length), longest };
  }
}

const para = (n: number) =>
  `Paragraph ${n} says **something** about \`src/a${n}.ts\`, and goes on for a while. `.repeat(3).trim();
const TEXTS: Record<string, string> = {
  paragraphs: Array.from({ length: 12 }, (_, i) => para(i)).join('\n\n'),
  'a list with empty lines between its items': `${para(1)}\n\n${Array.from({ length: 14 }, (_, i) => `${i + 1}. ${para(i)}`).join('\n\n')}\n\nAnd then.\n\n${para(2)}`,
  'code in a list': `${para(0)}\n\n1. First\n\n   \`\`\`ts\n   const a = 1;\n\n   const b = 2;\n   \`\`\`\n\n   More of the first.\n\n2. Second\n\n${para(1)}\n\n${para(2)}`,
  'code with empty lines, and what looks like Markdown in it': `${para(0)}\n\n${para(1)}\n\n\`\`\`md\n# Not a heading\n\n- not a list\n\n${para(3)}\n\n~~~\n\`\`\`\n\n${para(2)}`,
  'a table, a quote and headings': `# One\n\n${para(1)}\n\n| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |\n\n> ${para(2)}\n>\n> - in it\n\n## Two\n\n${para(3)}\n\n---\n\n${para(4)}`,
  'blocks set in by some spaces': `${para(1)}\n\n${para(2)}\n\n   - one\n   - two\n   - three\n\n${para(3)}\n\n${para(4)}\n\n   1. Open it\n   2. Choose\n   3. Save\n\n${para(5)}\n\n${para(6)}\n\n  \`\`\`ts\n  const a = 1;\n    b();\n  \`\`\`\n\n${para(7)}`,
  'a line under a line': `${para(1)}\n\n${para(2)}\n\nA heading\n---------\n\n${para(3)}\n\n* one\n* two\n\n- three\n\n${para(4)}`,
  'HTML that is only text': `${para(1)}\n\n${para(2)}\n\n<!-- a\n\n${para(3)}\n\nb -->\n\n${para(4)}\n\n<div>\nx\n\n${para(5)}`,
};

describe('a reply that is being written', () => {
  for (const [name, text] of Object.entries(TEXTS))
    it(`looks as it does in one: ${name}`, () => {
      for (const step of [9, 48]) {
        const { done, rest } = written(text, step);
        expect(done.text + rest).toBe(text);
        expect(done.pieces.join('')).toBe(done.text);
        expect(done.pieces.length).toBeGreaterThan(0);
        expect(flat([...done.pieces, rest].map((p) => html(p)).join(''))).toBe(flat(html(text)));
      }
    });

  it('reads only its end again, however long it gets', () => {
    const { done, longest } = written(Array.from({ length: 120 }, (_, i) => para(i)).join('\n\n'), 40);
    expect(done.text.length).toBeGreaterThan(20_000);
    expect(longest).toBeLessThan(1200);
  });

  it('waits with a number until it is clear whether a list goes on with it', () => {
    const list = `${para(1)}\n\n${para(2)}\n\n1. one`;
    const last = { at: 0 };
    html(`${list}\n\n2`, last);
    // By itself "2" is a paragraph, and the list before it done.
    expect(last.at).toBe(list.length + 2);
    expect(finish({ pieces: [], text: '' }, `${list}\n\n2`, last.at).pieces).toEqual([]);
  });

  it('begins again when another text takes its place, and waits for front matter to be there in full', () => {
    const kept: Finished = { pieces: ['One.\n\n'], text: 'One.\n\n' };
    expect(grown('One.\n\nTwo', kept)).toMatchObject({ done: kept, rest: 'Two', open: false });
    expect(grown('Another.\n\nTwo', kept)).toMatchObject({ done: { pieces: [] }, rest: 'Another.\n\nTwo' });
    expect(grown('---\ntitle: Plan\n')).toMatchObject({ front: null, open: true });
    expect(grown('---\ntitle: Plan\n---\nText')).toMatchObject({ open: false, rest: 'Text' });
    expect(grown('- one')).toMatchObject({ open: false });
  });

  it('is in one box, with its front matter as labels', () => {
    const text = `---\ntitle: Plan\ntags: [a]\n---\n\n${para(1)}\n\n${para(2)}`;
    expect(renderToStaticMarkup(createElement(GrowingMarkdown, { text }))).toBe(
      renderToStaticMarkup(createElement(Markdown, { text })),
    );
  });
});
