// Finding words in a chat (Ctrl+F): how text is compared, on the page and in the database alike. No DOM.
import type { Redactor } from './recording';

/** Between two blocks (paragraphs, list items, table cells): nothing I type matches across it. */
export const BLOCK = '\0';

const QUOTES: Record<string, string> = { '\u2018': "'", '\u2019': "'", '\u201c': '"', '\u201d': '"' };

/** The text as it is compared: small letters, straight quotes, and every space the same. Never longer or shorter. */
export function foldText(text: string): string {
  let low = text.toLowerCase();
  // A few letters get longer in lower case: those stay as they are, so a place in one is the same in the other.
  if (low.length !== text.length)
    low = Array.from(text, (c) => (c.toLowerCase().length === c.length ? c.toLowerCase() : c)).join('');
  return low.replace(/[\s\u2018\u2019\u201c\u201d]/g, (c) => QUOTES[c] ?? ' ');
}

/** What I typed, ready to compare; empty when there is nothing to look for. */
export const foldQuery = (query: string) => foldText(query).replace(/ +/g, ' ').trim();

/** A match in a folded text: its first letter, and the one after its last. */
export interface Place {
  from: number;
  to: number;
}

/** Where a folded query stands in a folded text, one after the other. Several spaces read as one on the page. */
export function placesOf(folded: string, query: string): Place[] {
  const out: Place[] = [];
  if (!query) return out;
  if (query.includes(' ')) {
    const words = query.split(' ').map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    for (const m of folded.matchAll(new RegExp(words.join(' +'), 'g')))
      out.push({ from: m.index, to: m.index + m[0].length });
    return out;
  }
  for (let i = folded.indexOf(query); i >= 0; i = folded.indexOf(query, i + query.length))
    out.push({ from: i, to: i + query.length });
  return out;
}

const FENCE = /^\s*(?:```|~~~)/;
const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/;

/**
 * One line's marks taken out: "**bold** [a link](x)" reads "bold a link". Between backticks nothing is a mark, and
 * a mark without its partner is a letter like any other: "__dirname", "*.ts". It looks for that partner only so far:
 * one endless line full of marks would hold up the whole app.
 */
function inline(line: string): string {
  // The code stands aside meanwhile, so that bold around it still finds its end.
  const code: string[] = [];
  return line
    .replace(/`+([^`]+)`+/g, (_all, inside: string) => `\ue000${code.push(inside) - 1}\ue001`)
    .replace(/!\[([^\]]{0,2000})\]\([^)]{0,2000}\)/g, '[image: $1]')
    .replace(/<((?:https?|mailto):[^>\s]{1,2000})>/g, '$1')
    .replace(/(?<!\\)\*\*(?=\S)(.{1,2000}?)(?<=[^\s\\])\*\*/g, '$1')
    .replace(/(?<![\w\\])__(?=\S)(.{1,2000}?)(?<=[^\s\\])__(?!\w)/g, '$1')
    .replace(/(?<!\\)~~(?=\S)(.{1,2000}?)(?<=[^\s\\])~~/g, '$1')
    .replace(/(?<![\\*])\*(?=[^\s*])(.{1,2000}?)(?<=[^\s\\*])\*(?!\*)/g, '$1')
    .replace(/(?<![\w\\])_(?=[^\s_])(.{1,2000}?)(?<=[^\s\\_])_(?!\w)/g, '$1')
    .replace(/\\([\\`*_{}[\]()#+\-.!|~>])/g, '$1')
    .replace(/\[([^\]]{1,2000})\]\((?:[^()]|\([^()]{0,2000}\)){0,2000}\)/g, '$1')
    .replace(/\ue000(\d+)\ue001/g, (_all, i: string) => code[Number(i)] ?? '');
}

/**
 * Whether something I wrote is drawn as Markdown: a heading, a list, a fence, or bold. Anything else shows letter
 * by letter as I typed it.
 */
export const isMarkdown = (text: string) => /^#{1,6}\s|^\s*[-*+]\s|^\s*\d+\.\s|^```|\*\*[^*\n]+\*\*/m.test(text);

/** Text shown as I typed it, but for the links to chats, which show their name. */
export const typedOf = (text: string) => text.replace(/\[(@[^\]]{1,300})\]\(chat:\d+\)/g, '$1');

/**
 * Markdown as it reads on the page, near enough to count in. A message on the page is counted from the page
 * itself; this is for the ones further back than what is drawn.
 */
export function plainOf(markdown: string): string {
  const out: string[] = [];
  let code = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (FENCE.test(line)) {
      code = !code;
      out.push(BLOCK);
    } else if (code) out.push(line, '\n');
    else if (!line.trim() || (line.length < 2000 && TABLE_RULE.test(line))) out.push(BLOCK);
    else {
      const m = /^\s*(?:>\s?)*\s*(#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)?(.*)$/.exec(line)!;
      if (m[1]) out.push(BLOCK);
      const row = /^\s*\|/.test(line);
      out.push(
        row
          ? inline(m[2]!)
              .split('|')
              .map((cell) => cell.trim())
              .join(BLOCK)
          : inline(m[2]!),
      );
      out.push(m[1]?.startsWith('#') || row ? BLOCK : '\n');
    }
  }
  return out.join('');
}

const TOOL_PATH_KEYS = new Set(['file_path', 'notebook_path', 'path', 'cwd', 'dir', 'directory', 'folder']);

export type ToolTextRedactor = Pick<Redactor, 'on' | 'path' | 'text'>;

/** Recursively masks paths and registered names inside a tool input while Recording mode is on. */
export function redactToolInput(rec: ToolTextRedactor | null | undefined, value: unknown, key = ''): unknown {
  if (!rec?.on || value === null || value === undefined) return value;
  if (typeof value === 'string') return TOOL_PATH_KEYS.has(key) ? rec.path(value) : rec.text(value);
  if (Array.isArray(value)) return value.map((v) => redactToolInput(rec, v, key));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = redactToolInput(rec, v, k);
    return out;
  }
  return value;
}

/** Human-readable detail text for a Read tool step (single path, plus optional range info). */
export function readToolDetail(input: Record<string, unknown>): string {
  const file = typeof input.file_path === 'string' ? input.file_path : '';
  if (!file) return JSON.stringify(input, null, 2) ?? '';
  const extras = Object.entries(input).filter(([k, v]) => k !== 'file_path' && v !== undefined && v !== null);
  if (extras.length === 0) return file;
  return `${file}\n${extras.map(([k, v]) => `${k}: ${String(v)}`).join(', ')}`;
}

/**
 * The searchable text of a tool step as it reads when opened in ToolCard (command, file path,
 * diff lines, inputs, and output), separated by BLOCK so matches never cross unrelated sections.
 * Applies Recording-mode masking when `rec` is on so stored search matches what is shown on screen.
 */
export function toolPlainText(
  tool: string,
  rawInput: unknown,
  result: string | null,
  rec?: ToolTextRedactor | null,
): string {
  const displayInput = redactToolInput(rec, rawInput);
  const i =
    displayInput && typeof displayInput === 'object' && !Array.isArray(displayInput)
      ? (displayInput as Record<string, unknown>)
      : {};
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const parts: string[] = [];
  const push = (t: string) => {
    if (t) parts.push(t);
  };
  const pushDiff = (before: string, after: string) => {
    if (before !== '') for (const l of before.split('\n')) parts.push(`- ${l}`);
    if (after !== '') for (const l of after.split('\n')) parts.push(`+ ${l}`);
  };

  if (tool === 'Edit' || tool === 'MultiEdit' || tool === 'Write') {
    push(str(i.file_path));
  }

  if (tool === 'Bash' || tool === 'PowerShell') {
    push(str(i.command));
  } else if (tool === 'Read') {
    push(readToolDetail(i));
  } else if (tool === 'Edit') {
    pushDiff(str(i.old_string), str(i.new_string));
  } else if (tool === 'MultiEdit' && Array.isArray(i.edits)) {
    for (const e of i.edits) {
      const edit = e && typeof e === 'object' && !Array.isArray(e) ? (e as Record<string, unknown>) : {};
      pushDiff(str(edit.old_string), str(edit.new_string));
    }
  } else if (tool === 'Write') {
    pushDiff('', str(i.content));
  } else if (tool === 'ExitPlanMode' && str(i.plan)) {
    push(str(i.plan));
  } else if (tool === 'mcp__switchboard__message_chat') {
    push(str(i.text));
  } else if (tool === 'mcp__switchboard__start_helper') {
    push(str(i.task));
  } else {
    push(JSON.stringify(displayInput, null, 2) ?? '');
  }

  if (result !== null) {
    push(rec?.on ? rec.text(result) : result);
  }

  return parts.join(BLOCK);
}
