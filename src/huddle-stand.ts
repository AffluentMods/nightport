// Where a huddle's members stand, read from their own last lines: no model is asked to sum it up.
import type { HuddleEntry, HuddleState } from '../electron/shared/types';

export interface Standing {
  /** Who agrees, of the ones still in it. */
  agree: number[];
  /** Who doesn't, with the one point each of them named. */
  open: { id: number; point: string }[];
  /** Still in it, and no vote of theirs yet. */
  quiet: number[];
  total: number;
}

export interface HuddleReplyView {
  /** Reply text with the trailing AGREE/DISAGREE control line removed (or held back while streaming). */
  body: string;
  /** Parsed stance when the control line is complete, otherwise null. */
  verdict: 'agree' | 'disagree' | null;
  /** The reason named after DISAGREE, or '' when none is given. */
  point: string;
  /** Plain-words stance shown on the reply, or null when no stance is present. */
  label: string | null;
  /** Text copied to the clipboard: never includes the raw AGREE/DISAGREE control line. */
  copyText: string;
}

const STRIP_LEAD = /^[\s*_`>#]+/;
const STRIP_TRAIL = /[\s*_`]+$/;
const HOLD_MARKERS = /^[\s*_>#]+$/;

function cleanPoint(raw: string): string {
  return raw.replace(STRIP_TRAIL, '').replace(STRIP_LEAD, '').trim();
}

type VerdictHit =
  | 'hold'
  | {
      verdict: 'agree' | 'disagree';
      hideLine: boolean;
      rest: string;
    };

function extractTail(rawLine: string, appClean: string, keywordLength: number): string {
  const edge = rawLine.replace(STRIP_LEAD, '').replace(STRIP_TRAIL, '');
  const m = /^(?:agree|disagree)[*_`]*([\s\S]*)$/i.exec(edge);
  return m ? (m[1] ?? '') : appClean.slice(keywordLength);
}

function matchVerdict(rawLine: string, unterminatedStream: boolean): VerdictHit | null {
  const trimmed = rawLine.trim();
  if (!trimmed) return null;

  // Unterminated formatting wrappers (e.g. "**" or "> ") may precede AGREE/DISAGREE while streaming.
  if (unterminatedStream && HOLD_MARKERS.test(trimmed)) return 'hold';

  // Use the exact same character strip and word-boundary match as electron/chat/huddle.ts verdictOf
  // so the screen and the app always agree on what counts as a vote.
  const appClean = rawLine.replace(/[*_`>#]/g, '').trim();
  if (!appClean) return null;

  if (unterminatedStream) {
    const lower = appClean.toLowerCase();
    // Hold back partial prefixes ("A", "AG", "DIS", "DISAG") and lowercase/mixed-case exact
    // "agree"/"disagree" before a newline or separator arrives, so words like "Agreement..."
    // or "Disagreeing..." never flash raw or falsely show a stance.
    const isStrictPrefix =
      (/^[a-z]+$/.test(lower) && lower.length < 'agree'.length && 'agree'.startsWith(lower)) ||
      (/^[a-z]+$/.test(lower) && lower.length < 'disagree'.length && 'disagree'.startsWith(lower));
    if (isStrictPrefix) return 'hold';
    if (lower === 'agree' && appClean !== 'AGREE') return 'hold';
    if (lower === 'disagree' && appClean !== 'DISAGREE') return 'hold';
  }

  const agreeMatch = /^(agree)\b/i.exec(appClean);
  const disagreeMatch = agreeMatch ? null : /^(disagree)\b/i.exec(appClean);
  if (!agreeMatch && !disagreeMatch) return null;

  const verdict: 'agree' | 'disagree' = agreeMatch ? 'agree' : 'disagree';
  const word = agreeMatch ? agreeMatch[1]! : disagreeMatch![1]!;
  const allCaps = word === word.toUpperCase();
  const tail = extractTail(rawLine, appClean, word.length);

  // Any last line starting with AGREE or DISAGREE in capitals is always a control line: hide it
  // and keep whatever follows as the point/detail so no words are lost.
  if (allCaps) {
    const rest = cleanPoint(tail.replace(/^\s*(?:[:.,!;]\s*|-(?:\s+|$))/, ''));
    return { verdict, hideLine: true, rest };
  }

  // Lowercase or mixed-case standalone ("Agree", "Disagree.") or explicit separator ("Disagree: ...").
  if (/^[.!]?$/.test(tail.trim())) {
    return { verdict, hideLine: true, rest: '' };
  }
  const sep = /^\s*(?:[:,]\s*|-\s+)([\s\S]*)$/.exec(tail) ?? (/^\s*-\s*$/.test(tail) ? ['', ''] : null);
  if (sep) {
    return { verdict, hideLine: true, rest: cleanPoint(sep[1] ?? '') };
  }

  // Normal writing that the app still counts as a vote (e.g. "Agree that the cache goes first."):
  // keep the text visible AND keep its stance label.
  const rest = cleanPoint(tail.replace(/^\s*[:,.-]+\s*/, ''));
  return { verdict, hideLine: false, rest };
}

/**
 * Separates a huddle reply's visible text from its trailing AGREE / DISAGREE control line.
 * With `streaming: true`, partial control-line prefixes on an unterminated final line are held back
 * so raw tokens never flash before the line finishes.
 */
export function parseHuddleReply(text: string, opts?: { streaming?: boolean }): HuddleReplyView {
  if (!text) return { body: '', verdict: null, point: '', label: null, copyText: '' };
  const lines = text.split(/\r?\n/);
  let lastIdx = lines.length - 1;
  while (lastIdx >= 0 && !lines[lastIdx]!.trim()) lastIdx--;
  if (lastIdx < 0) return { body: text, verdict: null, point: '', label: null, copyText: text };

  const unterminatedStream = Boolean(opts?.streaming) && lastIdx === lines.length - 1;
  const hit = matchVerdict(lines[lastIdx]!, unterminatedStream);
  if (!hit) return { body: text, verdict: null, point: '', label: null, copyText: text };

  if (hit === 'hold') {
    const body = lines.slice(0, lastIdx).join('\n').trimEnd();
    return { body, verdict: null, point: '', label: null, copyText: body };
  }

  const point = hit.verdict === 'disagree' ? hit.rest : '';

  if (!hit.hideLine) {
    return {
      body: text,
      verdict: hit.verdict,
      point,
      label: hit.verdict === 'agree' ? 'Agrees' : 'Disagrees',
      copyText: text,
    };
  }

  const body = lines.slice(0, lastIdx).join('\n').trimEnd();
  const label =
    hit.verdict === 'agree'
      ? hit.rest
        ? `Agrees: ${hit.rest}`
        : body
          ? 'Agrees'
          : 'Agrees, nothing to add'
      : hit.rest
        ? `Disagrees: ${hit.rest}`
        : 'Disagrees';

  return {
    body,
    verdict: hit.verdict,
    point,
    label,
    copyText: body || label,
  };
}

/** What a reply's DISAGREE line names, or ''. */
export function pointOf(text: string): string {
  return parseHuddleReply(text).point;
}

/** Null until somebody has voted (round 1 has no vote), and once it is written up. */
export function standingOf(
  state: Pick<HuddleState, 'members' | 'out' | 'verdicts' | 'entries' | 'concluding'>,
): Standing | null {
  if (state.concluding || state.entries.findLast((e) => e.kind === 'outcome' || e.from === 'affluent')?.kind)
    return null;
  const inIt = state.members.filter((id) => !state.out?.[id]);
  const agree = inIt.filter((id) => state.verdicts[id] === 'agree');
  const against = inIt.filter((id) => state.verdicts[id] === 'disagree');
  if (!agree.length && !against.length) return null;
  return {
    agree,
    open: against.map((id) => ({
      id,
      point: pointOf(state.entries.findLast((e) => e.from === id)?.text ?? ''),
    })),
    quiet: inIt.filter((id) => !state.verdicts[id]),
    total: inIt.length,
  };
}

/** Rounds up to this one fold into a line: the last two that were answered stay open. */
export function foldedUpTo(entries: readonly HuddleEntry[]): number {
  const answered = entries.reduce((n, e) => (typeof e.from === 'number' && e.round > n ? e.round : n), 0);
  return Math.max(0, answered - 2);
}
