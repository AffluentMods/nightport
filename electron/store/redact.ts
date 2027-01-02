// Secret redaction, applied before anything is stored or logged (plan 1.4).

export const REDACTION_MARK = '[REDACTED]';

export const REDACTION_PATTERNS: ReadonlyArray<readonly [string, RegExp]> = [
  ['anthropic', /sk-ant-[A-Za-z0-9_-]{20,}/g],
  ['openai', /sk-[A-Za-z0-9_-]{32,}/g],
  ['github', /(gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})/g],
  ['google', /AIza[0-9A-Za-z_-]{35}/g],
  ['aws', /AKIA[0-9A-Z]{16}/g],
  ['slack', /xox[abposr]-[A-Za-z0-9-]{10,}/g],
  ['private_key', /-----BEGIN [A-Z ]*?PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*?PRIVATE KEY-----/g],
  // A sign-in in a request's header. With a digit in it, or long: `Bearer YOUR_TOKEN` survives.
  ['bearer', /\bBearer\s+(?:(?=[A-Za-z0-9._~+/=-]*[0-9])[A-Za-z0-9._~+/=-]{16,}|[A-Za-z0-9._~+/=-]{40,})/gi],
  // Nightport's own: a chat's key on its pipe (as a variable, or as name and value), and the browser's pairing code.
  ['crew_key', /NIGHTPORT_CREW_KEY[\\"']*(?:\s*,\s*[\\"']*value[\\"']*)?\s*[:=]\s*[\\"']*[0-9a-f]{24,}/gi],
  ['browser_pairing', /nightport-browser:\d{1,5}:[A-Za-z0-9_-]{16,}/g],
  // Only values that look like secrets: 16+ key characters with at least one letter and one digit,
  // so code such as `token = getToken()` or `password: str` survives.
  [
    'assignment',
    /(password|passwd|secret|api[_-]?key|token)\s*[:=]\s*["']?(?=[A-Za-z0-9_+/=.-]*[0-9])(?=[A-Za-z0-9_+/=.-]*[a-z])[A-Za-z0-9_+/=.-]{16,}/gi,
  ],
];

export interface Redacted<T> {
  value: T;
  redacted: boolean;
}

export function redactText(text: string): Redacted<string> {
  let out = text;
  let redacted = false;
  for (const [, pattern] of REDACTION_PATTERNS) {
    pattern.lastIndex = 0;
    const next = out.replace(pattern, REDACTION_MARK);
    if (next !== out) {
      redacted = true;
      out = next;
    }
  }
  return { value: out, redacted };
}

/**
 * What a provider says in an error, fit to show: one line, without the key the request carried (a
 * misconfigured proxy can echo it) and without anything else that looks like one. Cut only after that,
 * so half a key can't stay behind.
 */
export function providerDetail(said: string, key: string | null | undefined, max = 200): string {
  const own = key && key.length >= 4 ? said.split(key).join(REDACTION_MARK) : said;
  return redactText(own).value.replace(/\s+/g, ' ').trim().slice(0, max);
}

/** Redacts every string inside a JSON-like value (object keys are left alone). */
export function redactValue(value: unknown): Redacted<unknown> {
  let redacted = false;
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') {
      const r = redactText(v);
      redacted ||= r.redacted;
      return r.value;
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v !== null && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, inner] of Object.entries(v)) out[k] = walk(inner);
      return out;
    }
    return v;
  };
  const out = walk(value);
  return { value: out, redacted };
}
