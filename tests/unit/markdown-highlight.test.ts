import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/api', () => ({ api: {}, unwrap: <T>(p: T) => p }));
import { highlightOnce, Markdown } from '../../src/components/Markdown';

// rehype-highlight makes a new highlighter each time a processor is made, registering every common
// grammar again and compiling the one it uses from scratch, and react-markdown makes a processor on
// every render. A chat of a few hundred replies with code paid that per reply, on every open.
const reply = (i: number) =>
  `Reply ${i}\n\n\`\`\`ts\n${'export const x = (a: number) => a * 2; // note\n'.repeat(20)}\`\`\`\n`;

describe('Markdown code highlighting', () => {
  // Timing is measured by tests/perf on a built app, not here, where a busy machine makes it flaky.
  it('shares one highlighter across renders', () => {
    const opts = { detect: false };
    expect(highlightOnce(opts)).toBe(highlightOnce(opts));
  });

  it('still highlights code blocks', () => {
    const html = renderToStaticMarkup(createElement(Markdown, { text: reply(1) }));
    expect(html).toContain('hljs');
    expect(html).toContain('hljs-keyword');
  });
});
