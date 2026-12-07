// Pure SVG sanitizer for Mermaid output: no DOM or Electron imports, so it is unit-tested on Node.
// Mermaid already runs with securityLevel: 'strict' and htmlLabels: false, and the rendered SVG is
// displayed inside an <img> blob URL (which browsers sandbox from script and network execution).
// This sanitizer adds a defense-in-depth pass before the blob URL is even created.

const FORBIDDEN_PAIRED_TAGS = [
  'script',
  'foreignobject',
  'iframe',
  'object',
  'embed',
  'audio',
  'video',
  'applet',
  'canvas',
];

const FORBIDDEN_SELF_CLOSING_TAGS = ['script', 'iframe', 'object', 'embed', 'link', 'meta', 'base', 'import'];

/**
 * Sanitizes a rendered Mermaid SVG string so it cannot execute script or reference external URLs.
 * Returns null if the input is not a valid <svg> document.
 */
export function sanitizeMermaidSvg(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const start = trimmed.search(/<svg\b/i);
  const end = trimmed.toLowerCase().lastIndexOf('</svg>');
  if (start < 0 || end < 0 || end <= start) return null;

  let svg = trimmed.slice(start, end + '</svg>'.length);

  // Strip dangerous paired tags (including nested/multiline content).
  for (const tag of FORBIDDEN_PAIRED_TAGS) {
    svg = svg.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, 'gi'), '');
  }
  // Strip any remaining self-closing or stray dangerous tags.
  for (const tag of FORBIDDEN_SELF_CLOSING_TAGS) {
    svg = svg.replace(new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi'), '');
  }

  // Strip inline event handler attributes (onload=, onclick=, onerror=, etc.).
  svg = svg.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');

  // Strip href / xlink:href / src / action / formaction unless it is a safe internal #fragment.
  svg = svg.replace(
    /\s+((?:xlink:)?href|src|action|formaction)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi,
    (_match, attr: string, dq?: string, sq?: string) => {
      const val = (dq ?? sq ?? '').trim();
      if (val.startsWith('#') && /^#[A-Za-z0-9_.:-]+$/.test(val)) {
        return ` ${attr}="${val}"`;
      }
      return '';
    },
  );

  // Neutralize any external url(...) references (http:, https:, //, javascript:, data:) in styles
  // while keeping internal url(#id) references needed for Mermaid arrow markers and clip paths.
  svg = svg.replace(/url\(\s*(['"]?)\s*([^)#][^)]*?)\s*\1\s*\)/gi, (_match, _q: string, target: string) => {
    const clean = target.trim();
    if (clean.startsWith('#')) return `url(${clean})`;
    return 'none';
  });

  // Strip CSS @import rules inside <style> blocks so stylesheets can never fetch external fonts/CSS.
  svg = svg.replace(/@import\b[^;]*;?/gi, '');

  // Ensure the root <svg> has the SVG XML namespace so <img src="blob:..."> renders reliably.
  svg = svg.replace(/<svg\b([^>]*)>/i, (full, attrs: string) => {
    if (/\bxmlns\s*=/i.test(attrs)) return full;
    return `<svg xmlns="http://www.w3.org/2000/svg"${attrs}>`;
  });

  if (!/<svg\b/i.test(svg) || !/<\/svg>\s*$/i.test(svg)) return null;
  return svg;
}
