// Whose key it is, by its form. Pure, so a page can say it while it is typed; nothing here keeps or sends one.
import type { PublicConnectionKind } from './profiles';

export interface KeyOwner {
  /** "Anthropic". */
  name: string;
  kind: PublicConnectionKind;
  /** For the ones reached through an address. */
  baseUrl: string | null;
}

export type KeyForm =
  | { is: 'key'; key: string; owner: KeyOwner }
  /** It looks like a key, and its form doesn't say whose. */
  | { is: 'whose'; key: string }
  /** Something else, and what, as the end of "This is ...". */
  | { is: 'other'; what: string };

const compatible = (name: string, baseUrl: string): KeyOwner => ({ name, kind: 'openai-compatible', baseUrl });
const ANTHROPIC: KeyOwner = { name: 'Anthropic', kind: 'anthropic', baseUrl: null };
const OPENAI: KeyOwner = { name: 'OpenAI', kind: 'openai', baseUrl: null };
const GOOGLE: KeyOwner = { name: 'Google Gemini', kind: 'gemini', baseUrl: null };

/** The narrow forms first: most begin with sk-. */
const FORMS: readonly (readonly [RegExp, KeyOwner])[] = [
  [/^sk-ant-api\d\d-[\w-]{20,}$/, ANTHROPIC],
  [/^sk-or-(v\d-)?[\w-]{20,}$/, compatible('OpenRouter', 'https://openrouter.ai/api/v1')],
  [/^sk-(proj|svcacct|None)-[\w-]{20,}$/, OPENAI],
  // The older ones carry "OpenAI" in base64 in the middle.
  [/^sk-\w*T3BlbkFJ\w+$/, OPENAI],
  [/^AIza[\w-]{35}$/, GOOGLE],
  [/^AQ\.[\w-]{20,}$/, GOOGLE],
  [/^gsk_\w{20,}$/, compatible('Groq', 'https://api.groq.com/openai/v1')],
  [/^xai-\w{20,}$/, compatible('xAI', 'https://api.x.ai/v1')],
];

/** A key as people paste it: with quotes, "Bearer", or the line of a settings file around it. */
export function cleanKey(pasted: string): string {
  return pasted
    .trim()
    .replace(/^(?:export\s+|set\s+|\$env:)?[A-Za-z_]\w*\s*[=:]\s*(?=\S)/, '')
    .replace(/^["'`]+|["'`;,]+$/g, '')
    .replace(/^Bearer\s+/i, '')
    .trim();
}

export function keyForm(pasted: string): KeyForm {
  // An address has a colon as well, so it is looked at before the line around a key is taken off.
  if (/^https?:\/\//i.test(pasted.trim())) return { is: 'other', what: 'a web address, not a key' };
  const key = cleanKey(pasted);
  if (!key) return { is: 'other', what: 'empty' };
  if (/\s/.test(key)) return { is: 'other', what: 'more than a key. Copy only the key itself' };
  if (/^[^@]+@[^@]+\.[^@]+$/.test(key)) return { is: 'other', what: 'an email address, not a key' };
  if (/^sk-ant-(oat|ort|sid)/.test(key)) return { is: 'other', what: 'a sign-in, not a key' };
  if (/^sk-(ant-)?admin/.test(key)) return { is: 'other', what: 'a key for managing an account. It can not ask an AI' };
  if (/[…•*]|\.\.\./.test(key)) return { is: 'other', what: 'a shortened key. Copy the whole one' };
  // A header can carry nothing else.
  if (!/^[\x21-\x7e]+$/.test(key)) return { is: 'other', what: 'not a key' };
  const owner = FORMS.find(([form]) => form.test(key))?.[1];
  if (owner) return { is: 'key', key, owner };
  // A company's own beginning with the rest cut off.
  if (/^(sk-ant-|sk-or-|sk-proj-|AIza)/.test(key))
    return { is: 'other', what: 'only a part of a key. Copy the whole one' };
  return key.length < 16 ? { is: 'other', what: 'too short for a key' } : { is: 'whose', key };
}

/** The numbers in a model's name, a date at its end left out: gpt-5.2 is above gpt-5. */
const version = (id: string): number[] =>
  (id.replace(/-?20\d{2}-?\d{2}-?\d{2}.*$/, '').match(/\d+/g) ?? []).map(Number);

const newerFirst = (a: string, b: string): number => {
  const [x, y] = [version(a), version(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++)
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0);
  // The same model with and without its date: the plain name.
  return a.length - b.length || a.localeCompare(b);
};

/** The everyday model of each, newest first; the first in the list when none of these is there. */
const EVERYDAY: Partial<Record<PublicConnectionKind, RegExp>> = {
  anthropic: /^claude-.*sonnet/,
  openai: /^gpt-\d+(\.\d+)?(-20\d{2}.*)?$/,
  gemini: /^gemini-\d+(\.\d+)?-flash$/,
};

export function suggestedModel(kind: PublicConnectionKind, ids: readonly string[]): string | null {
  const form = EVERYDAY[kind];
  const fit = form ? ids.filter((id) => form.test(id)).sort(newerFirst) : [];
  return fit[0] ?? ids[0] ?? null;
}
