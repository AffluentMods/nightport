// Links in Markdown that are files on this PC. Markdown was made for web addresses: it reads the `\.`
// in `C:\app\.github` as an escaped dot, and a colon as the end of a web scheme, so the way Windows
// writes a path came out as a link to nowhere.

/** The little of a Markdown tree this needs. */
interface Node {
  type: string;
  url?: string;
  children?: Node[];
  position?: { start: { offset?: number }; end: { offset?: number } };
}

/** A link's address as it's written in the source, before Markdown takes its escapes out. */
function written(node: Node, source: string): string | null {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (start === undefined || end === undefined) return null;
  // `[text](address "title")` after its text, or `[name]: address "title"`.
  const label = node.type === 'link' ? (node.children?.at(-1)?.position?.end.offset ?? start + 1) : start;
  const rest = source.slice(label, node.type === 'link' ? end - 1 : end);
  const m = (node.type === 'link' ? /^\]\(\s*(?:<([^>\n]*)>|(\S+))/ : /^\[[^\]]*\]:\s*(?:<([^>\n]*)>|(\S+))/).exec(
    rest,
  );
  return m ? (m[1] ?? m[2] ?? null) : null;
}

/** Whether the backslashes in an address are Windows' separators, not Markdown's escapes. */
function windowsPath(raw: string): boolean {
  const p = raw.replace(/^file:\/*/i, '');
  if (!p.includes('\\') || p.includes('/')) return false;
  return /^[a-z]:\\/i.test(p) || /\\[a-z0-9]/i.test(p);
}

/** A remark plugin: a Windows path in a link keeps every part of itself (`D:\app\.github` is `D:/app/.github`). */
export function remarkFileLinks() {
  return (tree: unknown, file: { value: unknown }) => {
    const source = String(file.value);
    const walk = (node: Node) => {
      if (node.type === 'link' || node.type === 'definition') {
        const raw = written(node, source);
        if (raw && windowsPath(raw)) node.url = raw.replace(/\\/g, '/');
      }
      node.children?.forEach(walk);
    };
    walk(tree as Node);
  };
}

/**
 * Addresses kept as they are, besides the web's: files (`file:`, `C:/x`, `x.ts:12`) and a chat's own
 * link. Main checks where a file points before anything opens.
 */
export const safeHref = (url: string): boolean =>
  /^(file:|chat:\d+$|[a-z]:([\\/]|%5C))/i.test(url) || /^[^/\\?#:]+\.[a-z0-9]+:\d+(?::\d+)?(?:-\d+)?$/i.test(url);

const slug = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');

/** The heading a `#section` link means, in the same document. */
export function headingFor(link: Element, href: string): Element | null {
  let want = href.slice(1);
  try {
    want = decodeURIComponent(want);
  } catch {
    // Not encoded: as it's written.
  }
  const all = link.closest('.markdown')?.querySelectorAll('h1, h2, h3, h4, h5, h6') ?? [];
  return [...all].find((h) => slug(h.textContent ?? '') === want.toLowerCase()) ?? null;
}
