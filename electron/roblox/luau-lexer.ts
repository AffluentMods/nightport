// Luau's words, one after another: comments left out, strings read as they are at run time, and the code inside an
// interpolated string read as code. For what only reads a game's scripts (place-audit.ts, preflight.ts): nothing here
// runs any. Pure.
export type LuauTokenKind = 'ident' | 'number' | 'string' | 'punct';

export interface LuauToken {
  kind: LuauTokenKind;
  value: string;
  raw: string;
  line: number;
  /** Number of hex/decimal byte escapes decoded inside a string token (for obfuscation detection). */
  byteEscapes?: number;
}

function isIdentStart(ch: string): boolean {
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_';
}

function isIdentPart(ch: string): boolean {
  return isIdentStart(ch) || (ch >= '0' && ch <= '9');
}

function isDigit(ch: string): boolean {
  return ch >= '0' && ch <= '9';
}

function isHexDigit(ch: string): boolean {
  return isDigit(ch) || (ch >= 'a' && ch <= 'f') || (ch >= 'A' && ch <= 'F');
}

/** Matches an opening long bracket `[=[` at index `pos`, returning `=` count or -1. */
function matchLongBracketOpen(src: string, pos: number): number {
  if (src[pos] !== '[') return -1;
  let i = pos + 1;
  while (i < src.length && src[i] === '=') i++;
  return src[i] === '[' ? i - (pos + 1) : -1;
}

/** Reads a long bracket body after `[=[` until matching `]=]`, returning `{ text, end, lines }`. */
function readLongBracket(src: string, openPos: number, eqCount: number): { text: string; end: number; lines: number } {
  const start = openPos + 2 + eqCount;
  const closer = `]${'='.repeat(eqCount)}]`;
  const closeIdx = src.indexOf(closer, start);
  const bodyEnd = closeIdx === -1 ? src.length : closeIdx;
  const end = closeIdx === -1 ? src.length : closeIdx + closer.length;
  const body = src.slice(start, bodyEnd);
  let lines = 0;
  for (let i = 0; i < body.length; i++) {
    if (body[i] === '\n') lines++;
  }
  return { text: body, end, lines };
}

/** Reads a quoted string (`'...'`, `"..."`, or `` `...` ``) and decodes Luau byte/unicode escapes. */
function readQuotedString(
  src: string,
  start: number,
  quote: string,
): { value: string; raw: string; end: number; lines: number; byteEscapes: number } {
  let i = start + 1;
  let value = '';
  let lines = 0;
  let byteEscapes = 0;
  while (i < src.length) {
    const ch = src[i]!;
    if (ch === quote) {
      i++;
      break;
    }
    if (ch === '\n') {
      lines++;
      if (quote !== '`') break; // unterminated short string
      value += ch;
      i++;
      continue;
    }
    if (ch === '\\' && i + 1 < src.length) {
      const next = src[i + 1]!;
      if (next === 'x' && i + 3 < src.length && isHexDigit(src[i + 2]!) && isHexDigit(src[i + 3]!)) {
        const code = parseInt(src.slice(i + 2, i + 4), 16);
        value += String.fromCharCode(code);
        byteEscapes++;
        i += 4;
        continue;
      }
      if (isDigit(next)) {
        let digits = next;
        let k = i + 2;
        while (k < src.length && digits.length < 3 && isDigit(src[k]!)) {
          digits += src[k]!;
          k++;
        }
        const code = parseInt(digits, 10);
        if (code <= 255) {
          value += String.fromCharCode(code);
          byteEscapes++;
        }
        i = k;
        continue;
      }
      if (next === 'u' && src[i + 2] === '{') {
        const closeBrace = src.indexOf('}', i + 3);
        if (closeBrace > i + 3 && closeBrace - (i + 3) <= 8) {
          const hex = src.slice(i + 3, closeBrace);
          if (/^[0-9a-fA-F]+$/.test(hex)) {
            const cp = parseInt(hex, 16);
            if (cp <= 0x10ffff) {
              value += String.fromCodePoint(cp);
              byteEscapes++;
            }
            i = closeBrace + 1;
            continue;
          }
        }
      }
      if (next === '\n') {
        lines++;
        value += '\n';
        i += 2;
        continue;
      }
      const escMap: Record<string, string> = { n: '\n', r: '\r', t: '\t', '\\': '\\', "'": "'", '"': '"', '`': '`' };
      value += escMap[next] ?? next;
      i += 2;
      continue;
    }
    value += ch;
    i++;
  }
  return { value, raw: src.slice(start, i), end: i, lines, byteEscapes };
}

const countLines = (s: string): number => {
  let n = 0;
  for (let k = 0; k < s.length; k++) if (s[k] === '\n') n++;
  return n;
};

/**
 * Index of the `}` closing an interpolation whose body starts at `start`, skipping strings, comments
 * and nested braces inside it; the end of the source when it never closes.
 */
function interpolationEnd(src: string, start: number): number {
  let depth = 1;
  let i = start;
  while (i < src.length) {
    const ch = src[i]!;
    if (ch === '-' && src[i + 1] === '-') {
      const eq = matchLongBracketOpen(src, i + 2);
      if (eq >= 0) i = readLongBracket(src, i + 2, eq).end;
      else while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if (ch === '[') {
      const eq = matchLongBracketOpen(src, i);
      if (eq >= 0) {
        i = readLongBracket(src, i, eq).end;
        continue;
      }
    }
    if (ch === "'" || ch === '"') {
      i = readQuotedString(src, i, ch).end;
      continue;
    }
    if (ch === '`') {
      i = readInterpolated(src, i, 1, []).end;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return i;
    i++;
  }
  return src.length;
}

/**
 * Reads a `...` string from its opening backtick: each text part becomes a string token, and each
 * {expression} is tokenized as code (line numbers kept). Returns the end index and the lines crossed.
 */
function readInterpolated(
  src: string,
  start: number,
  startLine: number,
  out: LuauToken[],
): { end: number; lines: number } {
  let i = start + 1;
  let segStart = i;
  /** Pushes the text part ending at `endIdx`; an empty one only when it is the whole string. */
  const pushText = (endIdx: number, last: boolean) => {
    const raw = src.slice(segStart, endIdx);
    if (!raw && !(last && segStart === start + 1)) return;
    const dec = readQuotedString(`\`${raw}\``, 0, '`');
    out.push({
      kind: 'string',
      value: dec.value,
      raw,
      line: startLine + countLines(src.slice(start, segStart)),
      byteEscapes: dec.byteEscapes,
    });
  };
  while (i < src.length) {
    const ch = src[i]!;
    if (ch === '\\') {
      // \u{...} holds a brace that is not an interpolation.
      if (src[i + 1] === 'u' && src[i + 2] === '{') {
        const close = src.indexOf('}', i + 3);
        i = close === -1 ? src.length : close + 1;
      } else i += 2;
      continue;
    }
    if (ch === '`') {
      pushText(i, true);
      i++;
      return { end: i, lines: countLines(src.slice(start, i)) };
    }
    if (ch === '{') {
      pushText(i, false);
      const close = interpolationEnd(src, i + 1);
      const body = src.slice(i + 1, close);
      const bodyLine = startLine + countLines(src.slice(start, i + 1));
      for (const t of tokenizeLuau(body)) out.push({ ...t, line: t.line + bodyLine - 1 });
      i = Math.min(close + 1, src.length);
      segStart = i;
      continue;
    }
    i++;
  }
  pushText(src.length, true);
  return { end: src.length, lines: countLines(src.slice(start)) };
}

/** Tokenizes Luau source code into a comment-free stream of tokens with 1-based line numbers. */
export function tokenizeLuau(src: string): LuauToken[] {
  const tokens: LuauToken[] = [];
  let i = 0;
  let line = 1;
  const len = src.length;

  while (i < len) {
    const ch = src[i]!;

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\f' || ch === '\v') {
      i++;
      continue;
    }
    if (ch === '\n') {
      line++;
      i++;
      continue;
    }

    // Comments: --[=[ ... ]=] (long block) or -- ... \n (line comment)
    if (ch === '-' && src[i + 1] === '-') {
      const eq = matchLongBracketOpen(src, i + 2);
      if (eq >= 0) {
        const blk = readLongBracket(src, i + 2, eq);
        i = blk.end;
        line += blk.lines;
      } else {
        i += 2;
        while (i < len && src[i] !== '\n') i++;
      }
      continue;
    }

    // Long bracket strings: [=[ ... ]=]
    if (ch === '[') {
      const eq = matchLongBracketOpen(src, i);
      if (eq >= 0) {
        const startLine = line;
        const blk = readLongBracket(src, i, eq);
        tokens.push({ kind: 'string', value: blk.text, raw: src.slice(i, blk.end), line: startLine });
        i = blk.end;
        line += blk.lines;
        continue;
      }
    }

    // Interpolated strings: the text parts are strings, and the code inside {...} is tokenized as
    // code, so nothing can hide in an interpolation.
    if (ch === '`') {
      const r = readInterpolated(src, i, line, tokens);
      i = r.end;
      line += r.lines;
      continue;
    }

    // Short strings
    if (ch === "'" || ch === '"') {
      const startLine = line;
      const str = readQuotedString(src, i, ch);
      tokens.push({
        kind: 'string',
        value: str.value,
        raw: str.raw,
        line: startLine,
        byteEscapes: str.byteEscapes,
      });
      i = str.end;
      line += str.lines;
      continue;
    }

    // Identifiers & keywords
    if (isIdentStart(ch)) {
      const start = i;
      i++;
      while (i < len && isIdentPart(src[i]!)) i++;
      const ident = src.slice(start, i);
      tokens.push({ kind: 'ident', value: ident, raw: ident, line });
      continue;
    }

    // Numeric literals (hex 0x..., binary 0b..., decimal/float with optional _ separators)
    if (isDigit(ch) || (ch === '.' && i + 1 < len && isDigit(src[i + 1]!))) {
      const start = i;
      if (ch === '0' && (src[i + 1] === 'x' || src[i + 1] === 'X')) {
        i += 2;
        while (i < len && (isHexDigit(src[i]!) || src[i] === '_')) i++;
      } else if (ch === '0' && (src[i + 1] === 'b' || src[i + 1] === 'B')) {
        i += 2;
        while (i < len && (src[i] === '0' || src[i] === '1' || src[i] === '_')) i++;
      } else {
        while (i < len && (isDigit(src[i]!) || src[i] === '_')) i++;
        if (src[i] === '.' && src[i + 1] !== '.') {
          i++;
          while (i < len && (isDigit(src[i]!) || src[i] === '_')) i++;
        }
        if (src[i] === 'e' || src[i] === 'E') {
          i++;
          if (src[i] === '+' || src[i] === '-') i++;
          while (i < len && (isDigit(src[i]!) || src[i] === '_')) i++;
        }
      }
      const raw = src.slice(start, i);
      tokens.push({ kind: 'number', value: raw.replace(/_/g, ''), raw, line });
      continue;
    }

    // Multi-char punctuation
    const two = src.slice(i, i + 2);
    if (two === '..' || two === '==' || two === '~=' || two === '<=' || two === '>=' || two === '::') {
      tokens.push({ kind: 'punct', value: two, raw: two, line });
      i += 2;
      continue;
    }

    tokens.push({ kind: 'punct', value: ch, raw: ch, line });
    i++;
  }

  return tokens;
}
