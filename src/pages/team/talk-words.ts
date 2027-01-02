// The words of a talk ("Talk it over"), read from its state: who agrees, what is still open, what the answer is.
// No model is asked to sum anything up, and the vote lines they write (huddle-stand.ts) are never shown.
import { inNewWords } from '../../../electron/shared/ai-names';
import type { HuddleState } from '../../../electron/shared/types';
import { parseHuddleReply, standingOf, type Standing } from '../../huddle-stand';
import { formatDuration } from '../../words';

/** The plain text of a line of Markdown: no bold, code marks, links or heading signs. */
export const plainLine = (line: string): string =>
  line
    .replace(/^\s*(?:#{1,6}|>|[-*+]|\d+[.)])\s+/, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`]{1,3}(\S(?:.*?\S)?)[*_`]{1,3}/g, '$1')
    .trim();

/** Cut at a word, with "..." when there was more. */
export function clip(text: string, most: number): string {
  if (text.length <= most) return text;
  const cut = text.slice(0, most + 1);
  const at = cut.lastIndexOf(' ');
  return `${cut.slice(0, at > most * 0.6 ? at : most).replace(/[\s,;:.]+$/, '')}...`;
}

/** The first line of what I asked, as the page's title. */
export const titleOf = (topic: string): string =>
  clip(plainLine(topic.split(/\r?\n/).find((l) => l.trim()) ?? ''), 90) || 'Talk it over';

const firstSentence = (line: string): { first: string; more: string } => {
  const m = /^(.+?[.!?])(?:\s+|$)(?=[A-Z0-9"'([]|$)/.exec(line);
  return m ? { first: m[1]!, more: line.slice(m[0].length) } : { first: line, more: '' };
};

/** The longest headline an answer gets: past this the first sentence is a paragraph, not a headline. */
const HEADLINE_MAX = 110;

/** The answer's own first sentence as its headline, and what comes after it. Nothing is added or reworded. */
export function headlineOf(answer: string): { headline: string | null; rest: string } {
  const lines = answer.replace(/\r\n/g, '\n').split('\n');
  const at = lines.findIndex((l) => l.trim());
  if (at < 0) return { headline: null, rest: '' };
  const line = lines[at]!;
  // A table, a code block or a list can't lose its first line.
  if (/^\s*(?:```|~~~|\||[-*+]\s|\d+[.)]\s|>)/.test(line)) return { headline: null, rest: answer.trim() };
  const plain = plainLine(line);
  const { first, more } = firstSentence(plain);
  if (!first || first.length > HEADLINE_MAX) return { headline: null, rest: answer.trim() };
  const rest = [more, ...lines.slice(at + 1)].join('\n').trim();
  return { headline: first.replace(/[.:]$/, ''), rest };
}

const opening = (body: string): string => {
  const line = body.split(/\r?\n/).find((l) => plainLine(l));
  return line ? clip(firstSentence(plainLine(line)).first, 160) : '';
};

/**
 * What a member said last, in its first sentence; '' while it has said nothing. One that only agreed has what it
 * said before that, marked as earlier: it can have come round to another's view since.
 */
export function lastSaid(entries: HuddleState['entries'], id: number): string {
  const views = entries.filter((e) => e.from === id && !e.kind).map((e) => parseHuddleReply(e.text));
  const last = views.at(-1);
  if (!last) return '';
  const now = opening(last.body) || last.point;
  if (now || last.verdict !== 'agree') return now;
  const before = opening(views.findLast((v) => opening(v.body))?.body ?? '');
  return before ? `Earlier: ${before}` : 'Nothing to add';
}

export type Stance = 'agrees' | 'changed' | 'against';

/** Where a member stands: it agrees, it agrees after it didn't, or it doesn't. Null before its first vote. */
export function stanceOf(state: Pick<HuddleState, 'entries' | 'verdicts'>, id: number): Stance | null {
  const now = state.verdicts[id];
  if (now === 'disagree') return 'against';
  if (now !== 'agree') return null;
  const was = state.entries.some((e) => e.from === id && !e.kind && parseHuddleReply(e.text).verdict === 'disagree');
  return was ? 'changed' : 'agrees';
}

export const STANCE_WORDS: Record<Stance, string> = {
  agrees: 'Agrees',
  changed: 'Changed its mind',
  against: "Doesn't agree",
};

const NUMBERS = ['Nobody', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight'];

/** "Two agree, one point is open." The head of the open point. */
export function openWords(s: Pick<Standing, 'agree' | 'open'>): string {
  const n = s.agree.length;
  const agree = `${NUMBERS[n] ?? n} ${n === 1 ? 'agrees' : n === 0 ? 'agrees yet' : 'agree'}`;
  const m = s.open.length;
  return `${agree}, ${m === 1 ? 'one point is' : `${(NUMBERS[m] ?? String(m)).toLowerCase()} points are`} open`;
}

/** "Claude", "Claude and Gemini", "Claude, ChatGPT and Gemini". */
export function listed(names: readonly string[]): string {
  if (names.length < 2) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/** Under the title: what is going on, for how long, and when it stops by itself. */
export function talkSub(state: HuddleState, now: number, names: readonly string[]): string {
  const plan = state.mode === 'plan';
  if (state.concluding)
    return plan ? 'They are done. One of them writes the plan up now.' : 'One of them writes the answer now.';
  const rounds = `${state.round} ${state.round === 1 ? 'round' : 'rounds'}`;
  if (state.status === 'running') {
    if (state.paused) return `Paused after round ${state.round}. The clock is stopped.`;
    const began = state.runAt ?? state.startedAt;
    const sofar = formatDuration(Math.max(0, now - began));
    const whole = Math.round((state.endsAt - began) / 60_000);
    const stops =
      state.rounds !== undefined
        ? state.rounds === 1
          ? 'It stops after this round.'
          : `It stops after ${state.rounds} rounds.`
        : whole > 0
          ? `It stops by itself after ${whole} ${whole === 1 ? 'minute' : 'minutes'}.`
          : 'It stops by itself.';
    return `They are talking. Round ${Math.max(1, state.round)}, ${sofar} so far. ${stops}`;
  }
  if (state.status === 'agreed') return `${listed(names)} agreed after ${rounds}.`;
  if (state.stoppedByMe) return `You stopped it after ${rounds}.`;
  if (state.outOfRounds) return `They didn't all agree in ${rounds}.`;
  if (state.status === 'timeout') return `The time was up after ${rounds}, and they didn't all agree.`;
  return `It ended after ${rounds}.`;
}

/** Where they stand, also once it is over (standingOf keeps quiet after an answer is written). */
export function standsNow(state: HuddleState): Standing | null {
  return standingOf({
    members: state.members,
    verdicts: state.verdicts,
    concluding: false,
    entries: state.entries.filter((e) => e.kind !== 'outcome'),
    ...(state.out ? { out: state.out } : {}),
  });
}

/** A line of Nightport's own in the talk, with the AIs called as they are everywhere else. */
export const noteWords = (note: string): string => inNewWords(note).replace('until Resume', 'until you press Go on');
