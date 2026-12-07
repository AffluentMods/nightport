import { describe, expect, it } from 'vitest';
import { sanitizeMermaidSvg } from '../../src/components/mermaidSanitize';

describe('sanitizeMermaidSvg', () => {
  it('preserves valid SVG and internal marker references while ensuring xmlns', () => {
    const raw =
      '<svg viewBox="0 0 100 50"><defs><marker id="arrow"><path d="M0 0 L5 5"/></marker></defs><path d="M0 0 L10 10" marker-end="url(#arrow)"/><a href="#node1"><text>OK</text></a></svg>';
    const clean = sanitizeMermaidSvg(raw);
    expect(clean).not.toBeNull();
    expect(clean).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(clean).toContain('url(#arrow)');
    expect(clean).toContain('href="#node1"');
    expect(clean).toContain('<text>OK</text>');
  });

  it('strips scripts, foreignObject, event handlers, external links, and CSS imports', () => {
    const hostile = [
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)">',
      '<style>@import url("https://evil.example/a.css"); .a { background: url(https://evil.example/bg.png); }</style>',
      '<script>fetch("https://evil.example")</script>',
      '<foreignObject width="100" height="100"><img src="https://evil.example/p.png" onerror="alert(2)"/></foreignObject>',
      '<a href="javascript:alert(3)" xlink:href="https://evil.example/click" onclick="alert(4)"><text>Hi</text></a>',
      '<iframe src="https://evil.example"></iframe>',
      '</svg>',
    ].join('');
    const clean = sanitizeMermaidSvg(hostile)!;
    expect(clean).not.toMatch(/<script/i);
    expect(clean).not.toMatch(/<foreignObject/i);
    expect(clean).not.toMatch(/<iframe/i);
    expect(clean).not.toMatch(/onload|onclick|onerror/i);
    expect(clean).not.toMatch(/javascript:/i);
    expect(clean).not.toMatch(/evil\.example/i);
    expect(clean).not.toMatch(/@import/i);
    expect(clean).toContain('<text>Hi</text>');
  });

  it('returns null for empty or non-SVG content', () => {
    expect(sanitizeMermaidSvg('')).toBeNull();
    expect(sanitizeMermaidSvg('<div>not an svg</div>')).toBeNull();
  });
});
