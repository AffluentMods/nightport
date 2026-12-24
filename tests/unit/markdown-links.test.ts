import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/api', () => ({ api: {}, unwrap: <T>(p: T) => p }));
import { Markdown } from '../../src/components/Markdown';

/** The address a link in Markdown ends up with, or null when it isn't a link at all. */
const href = (md: string) =>
  /<a href="([^"]*)"/.exec(renderToStaticMarkup(createElement(Markdown, { text: md })))?.[1] ?? null;

// Markdown takes `\.` for an escaped dot and `D:` for a web scheme: a Windows path in a link came out
// with parts missing, or with no address at all, blue and dead.
describe('links to files in Markdown', () => {
  it('a Windows path keeps every part of itself, however it is written', () => {
    expect(href(String.raw`[a](D:\GameAssets\Foley\sfx_v2)`)).toBe('D:/GameAssets/Foley/sfx_v2');
    expect(href(String.raw`[a](D:\proj\.claude\_x\-y)`)).toBe('D:/proj/.claude/_x/-y');
    expect(href(String.raw`[a](<D:\Game Assets\x>)`)).toBe('D:/Game%20Assets/x');
    expect(href(String.raw`[a](file:///D:\proj\.claude\x)`)).toBe('file:///D:/proj/.claude/x');
    expect(href(String.raw`[a](src\.github\ci.yml)`)).toBe('src/.github/ci.yml');
    expect(href(String.raw`[a](D:\proj\x "its title")`)).toBe('D:/proj/x');
    expect(href(String.raw`[**bold** ` + '`code`' + String.raw`](D:\proj\.x)`)).toBe('D:/proj/.x');
    expect(href('[a][1]\n\n' + String.raw`[1]: D:\proj\.claude\x`)).toBe('D:/proj/.claude/x');
  });

  it('other addresses are as they were', () => {
    expect(href('[a](D:/GameAssets/x)')).toBe('D:/GameAssets/x');
    expect(href('[a](file:///D:/a%20b)')).toBe('file:///D:/a%20b');
    expect(href('[a](https://example.com/a?b=c)')).toBe('https://example.com/a?b=c');
    expect(href(String.raw`[a](docs/my\_file.md)`)).toBe('docs/my_file.md');
    expect(href(String.raw`[a](https://example.com/a\_b)`)).toBe('https://example.com/a_b');
  });

  it('a file with a line on the end is a file, not a web scheme', () => {
    expect(href('[a](x.ts:12)')).toBe('x.ts:12');
    expect(href('[a](x.test.ts:12:4)')).toBe('x.test.ts:12:4');
    expect(href('[a](src/x.ts:12)')).toBe('src/x.ts:12');
  });

  it("an address that's dropped isn't shown as a link", () => {
    for (const bad of ['javascript:alert%281%29', 'data:text/html,x', 'vbscript:x', 'x.js:alert'])
      expect(href(`[a](${bad})`), bad).toBeNull();
  });
});
