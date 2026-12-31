// "Make it better" as a loop that ends: look at how it is, change one thing, look again under the same conditions, have
// somebody else compare, stop. This file only decides what comes next. It starts nothing, reads no file and asks nobody:
// the app hands it a move and what the app itself knows, and gets the next step back. No Electron imports.
//
// A chat only ever names evidence. What that evidence is (its build, its conditions, what its checks said) comes from
// `Facts`, which the app fills from its own records. So a chat can't claim a result, only point at one.
import { z } from 'zod';
import { MAX_ASKS, NARROWED, PROOF_WAYS, type ProofAsk, type ProofPoint, type ProofState } from '../shared/proof';
import type { VerifyState } from '../shared/verification';

/** Fixes one review may try. */
export const MAX_FIXES = 2;
/** Moves in a row that count for nothing before it stops. */
export const MAX_REFUSED = 3;
const MAX_SETUPS = 4;

// ---------- What is asked ----------

const line = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\r\n]*$/); // prettier-ignore
const id = line(200);
const amount = z.number().nonnegative();

/** Where it is looked at. Before and after have to be the same in every part of it. */
const SETUP = z.strictObject({
  /** "desktop", "narrow": the asks name it. */
  name: line(40),
  /** The page, level or camera. */
  scene: line(200),
  viewport: z.strictObject({
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    /** Zoom or resolution scale. */
    scale: z.number().positive(),
  }),
  /** What is put in: a recorded input, a script, sample data, a seed. */
  input: line(200),
  /** The PC and build settings, where they matter (frame times). */
  machine: line(200).optional(),
});
export type Setup = z.infer<typeof SETUP>;

const MEASURE = z.strictObject({
  /** Its key in the evidence's `measures`. */
  name: line(60),
  better: z.enum(['higher', 'lower']),
  /** From here on it holds. */
  target: z.number(),
  /** Less than this is noise, not a gain. */
  gain: amount,
  /** How much worse it may get while it still holds. Left out: only missing the target counts. */
  slack: amount.optional(),
});
export type Measure = z.infer<typeof MEASURE>;

/** The frame times that may answer for speed; speedFact() in facts.ts fills them. An average hides every stutter. */
export const FRAME_MEASURES = ['frameP95Ms', 'frameWorstMs'] as const;

/**
 * What kind of thing an ask claims, and what can show it. look: how it looks standing still. task: something can be
 * done with it, such as paying by keyboard alone. timing: how even the frames come. feel: how it is to play or use.
 * A still picture shows none of the last three, and no check feels anything.
 */
const SHOWN_BY = {
  look: ['picture', 'run', 'person', 'device'],
  task: ['run', 'person', 'device'],
  timing: ['speed', 'device'],
  feel: ['person', 'device'],
} as const satisfies Record<string, readonly ProofAsk['by'][]>;
export type AskAbout = keyof typeof SHOWN_BY;

/** What a thing is done with. none: nothing is pressed for it, such as a build or a start. */
const USING = ['keyboard', 'pointer', 'touch', 'controller', 'none'] as const;
export type Using = (typeof USING)[number];

const ASK = z.strictObject({
  what: line(300),
  about: z.enum(['look', 'task', 'timing', 'feel']),
  by: z.enum(PROOF_WAYS),
  /** task: what it has to be done with. A check that did it another way is no answer. */
  using: z.enum(USING).optional(),
  /** The setup it is looked at in. */
  setup: line(40),
  /** run: the project's checks that have to pass, by id. */
  checks: z.array(id).max(20).default([]),
  /** run: only these tests, for a game's tests and playtests. A run of other tests is no answer. */
  tests: line(200).optional(),
  /** run, speed: a number that says how far off it is. speed needs one. */
  measure: MEASURE.optional(),
});

export const REVIEW_PLAN = z.strictObject({
  kind: z.enum(['ui', 'game']),
  /** What I want, in my words. */
  goal: line(500),
  /** What is changed: an app, a page, a level. */
  artifact: id,
  /** The build it starts from. Not a commit when files changed since: see README. */
  baseline: id,
  setups: z.array(SETUP).min(1).max(MAX_SETUPS),
  asks: z.array(ASK).min(1).max(MAX_ASKS),
  /** The chats that build it, with their helpers: none of them may review it. */
  builders: z.array(id).min(1).max(40),
  budget: z.strictObject({
    /** Moves in all, refused ones too. */
    moves: z.number().int().min(1).max(40),
    ms: z.number().positive(),
    /** In whatever the app counts: tokens, cents. */
    spend: z.number().positive(),
  }),
});
export type ReviewPlanInput = z.input<typeof REVIEW_PLAN>;

export interface ReviewAsk extends Pick<ProofAsk, 'n' | 'what' | 'by' | 'checks' | 'tests'> {
  about: AskAbout;
  using?: Using;
  setup: string;
  measure?: Measure;
}
export type ReviewPlan = Omit<z.infer<typeof REVIEW_PLAN>, 'asks'> & { asks: ReviewAsk[] };

/** Answered by results the app read itself. */
const measured = (a: Pick<ReviewAsk, 'by'>) => a.by === 'run' || a.by === 'speed';
/** Never answered by a check or a chat: taste, comfort, and whether it ran on real hardware. */
const mine = (a: Pick<ReviewAsk, 'by'>) => a.by === 'person' || a.by === 'device';

// ---------- What the app knows ----------

/** One check as the app's own runner recorded it. facts.ts makes these from a run. */
export interface CheckFact {
  id: string;
  state: VerifyState;
  /** The only tests that ran; left out when all of them did. */
  tests?: string;
  /** The one thing it pressed or touched the app with, as the project set the check up. Left out: not known, or mixed. */
  drove?: Exclude<Using, 'none'>;
}

/** One look at one build in one setup. Written by the app, never by a chat. */
export interface EvidenceFact {
  id: string;
  artifact: string;
  build: string;
  setup: Omit<Setup, 'name'>;
  /** When the look began. */
  at: number;
  run: { id: string; checks: readonly CheckFact[] } | null;
  measures: Readonly<Record<string, number>>;
  /** How far apart a measure came out when the same build was measured again. Left out: it was measured once. */
  spread: Readonly<Record<string, number>>;
  /** What the picture is, by its content. */
  picture: string | null;
  /** Taken again right after, it came out the same, within what the project allows. null: it was taken once. */
  steady: boolean | null;
  /** The recording of the setup's input being played on this build, by its content. null: there is none. */
  playback: string | null;
}

/** Two pictures as the app showed them to somebody, side by side and without saying which is the new one. */
export interface PairFact {
  id: string;
  /** Evidence ids. */
  left: string;
  right: string;
  /** The chat that was shown them; null: me. */
  shownTo: string | null;
  at: number;
}

export interface Facts {
  now: number;
  /** The build the artifact is at right now. */
  build: string;
  /** Spent on this review so far, in the budget's unit. */
  spent: number;
  evidence: ReadonlyMap<string, EvidenceFact>;
  /** Needed for a review only. */
  pairs?: ReadonlyMap<string, PairFact>;
}

// ---------- What can be said ----------

const ids = z.array(id).min(1).max(MAX_SETUPS);
const VERDICT = z.strictObject({
  ask: z.number().int().positive(),
  /** The same two pictures twice, the second time the other way round. It isn't told which one is new. */
  looks: z
    .array(
      z.strictObject({
        /** The pair it was shown. */
        pair: id,
        better: z.enum(['left', 'right', 'same']),
        /** Whether what was asked holds in each. */
        left: z.boolean(),
        right: z.boolean(),
        why: line(500),
      }),
    )
    .length(2),
});

/** What a chat may say. My own moves are not in here, so parsing with this keeps a chat from making them. */
export const CHAT_MOVE = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('baseline'), evidence: ids }),
  z.strictObject({ type: z.literal('fixed'), change: line(300) }),
  z.strictObject({ type: z.literal('candidate'), evidence: ids }),
  z.strictObject({
    type: z.literal('review'),
    verdicts: z.array(VERDICT).min(1).max(MAX_ASKS),
  }),
  z.strictObject({ type: z.literal('cant'), why: line(300) }),
]);
export type ChatMove = z.infer<typeof CHAT_MOVE>;

export type OwnerMove =
  /** My word on something only I can say, about the build I tried. */
  { type: 'say'; ask: number; holds: boolean; why: string; build: string; device?: string } | { type: 'cancel' };

/** The app says who it is. Never taken from what a chat wrote. */
export type Actor = { kind: 'chat'; id: string } | { kind: 'owner' };

export type Move =
  | { by: Actor; move: ChatMove }
  | { by: { kind: 'owner' }; move: OwnerMove }
  /** Nothing happened, time did: for the budget. */
  | { by: { kind: 'app' }; move: { type: 'tick' } };

// ---------- How it stands ----------

export type ReviewAction = 'inspect' | 'fix' | 'recheck' | 'review' | 'stop';

/**
 * holds: all of it was shown. already: it was fine before anything was changed. yours: the rest is mine to say.
 * rejected: I said no. missing: something can't be shown, so nobody can tell. attempts, budget: used up.
 */
export type StopReason =
  | 'holds'
  | 'already'
  | 'yours'
  | 'rejected'
  | 'missing'
  | 'regression'
  | 'no-gain'
  | 'attempts'
  | 'budget'
  | 'cancelled';

export interface Decision {
  action: ReviewAction;
  /** Set when it stops. */
  reason: StopReason | null;
  /** One line, for the chat and for me. */
  why: string;
  /** The asks it is about, by number. */
  asks: number[];
  /** When it stops: the build worth keeping. A suggestion; nothing is put back here. */
  keep: string | null;
}

type Compared = 'better' | 'same' | 'worse';
interface Said {
  ask: number;
  holds: boolean;
  compared?: Compared;
  why: string;
  /** null: me. */
  by: string | null;
  at: number;
  device?: string;
}

/** One build as it was looked at. */
interface Look {
  /** 0 for the baseline, then the fix it came from. */
  attempt: number;
  build: string;
  at: number;
  /** By setup name. */
  evidence: Record<string, EvidenceFact>;
  says: Said[];
}

/** Plain JSON: keep it as it is and go on from it later. */
export interface ReviewState {
  v: 1;
  plan: ReviewPlan;
  startedAt: number;
  /** The latest time seen: a clock set back doesn't give time back. */
  now: number;
  moves: number;
  /** Refused in a row. */
  refused: number;
  fixes: { build: string; at: number; by: string | null; change: string }[];
  /** The baseline, then every candidate that was a step forward, the newest last. */
  looks: Look[];
  /** The one being decided on: it waits for a review, or is what it ended with. */
  candidate: Look | null;
  /** Evidence, runs and pictures that were used, also those of a candidate that was dropped. */
  used: string[];
  decision: Decision;
}

export interface Stepped {
  state: ReviewState;
  accepted: boolean;
  /** Why it counted for nothing; null when it was accepted. */
  refused: string | null;
}

const go = (action: ReviewAction, why: string, asks: number[] = []): Decision => ({
  action,
  reason: null,
  why,
  asks,
  keep: null,
});
const stop = (reason: StopReason, why: string, keep: string | null, asks: number[] = []): Decision => ({
  action: 'stop',
  reason,
  why,
  asks,
  keep,
});

const list = (n: readonly number[]) => (n.length === 1 ? `Ask ${n[0]}` : `Asks ${n.join(', ')}`);
const unique = (l: readonly string[]) => new Set(l).size === l.length;

/** Starts a review. Throws in plain words when it couldn't be decided anyway. */
export function startReview(input: unknown, now: number): ReviewState {
  const parsed = REVIEW_PLAN.safeParse(input);
  if (!parsed.success) {
    const at = parsed.error.issues[0]!;
    throw new Error(`${at.path.join('.') || 'The plan'}: ${at.message}`);
  }
  const plan: ReviewPlan = { ...parsed.data, asks: parsed.data.asks.map((a, i) => ({ ...a, n: i + 1 })) };
  if (!unique(plan.setups.map((s) => s.name))) throw new Error('Two setups have the same name.');
  if (plan.setups.some((x, i) => plan.setups.some((y, j) => j < i && sameSetup(x, y))))
    throw new Error('Two setups are the same under two names.');
  for (const a of plan.asks) {
    if (!plan.setups.some((s) => s.name === a.setup)) throw new Error(`Ask ${a.n} names no setup of this review.`);
    if (a.by === 'run' && !a.checks.length) throw new Error(`Ask ${a.n} needs the checks that have to pass.`);
    if (!(SHOWN_BY[a.about] as readonly string[]).includes(a.by))
      throw new Error(`Ask ${a.n}: ${a.by} can't show ${a.about}. It takes ${SHOWN_BY[a.about].join(', ')}.`);
    if ((a.about === 'task') !== (a.using !== undefined))
      throw new Error(`Ask ${a.n}: a task, and nothing else, says what it is done with: ${USING.join(', ')}.`);
    if (a.by === 'speed' && !a.measure) throw new Error(`Ask ${a.n} needs a measure with a target.`);
    if (a.by === 'speed' && !(FRAME_MEASURES as readonly string[]).includes(a.measure!.name))
      throw new Error(`Ask ${a.n}: speed is measured in frame times: ${FRAME_MEASURES.join(' or ')}.`);
    if (a.by === 'speed' && a.measure!.better !== 'lower') throw new Error(`Ask ${a.n}: a shorter frame is better.`);
    if (a.by !== 'run' && (a.checks.length || a.tests)) throw new Error(`Ask ${a.n}: only run takes checks and tests.`);
    if (!measured(a) && a.measure) throw new Error(`Ask ${a.n}: only run and speed can be measured.`);
  }
  if (plan.asks.every(mine))
    throw new Error('It needs one ask that a check or another chat can answer, or nothing here can tell.');
  return {
    v: 1,
    plan,
    startedAt: now,
    now,
    moves: 0,
    refused: 0,
    fixes: [],
    looks: [],
    candidate: null,
    used: [],
    decision: go('inspect', 'Show how it is before anything is changed, in each setup.'),
  };
}

// ---------- Reading evidence ----------

const sameSetup = (want: Setup, got: Omit<Setup, 'name'>) =>
  want.scene === got.scene &&
  want.input === got.input &&
  want.machine === got.machine &&
  want.viewport.width === got.viewport.width &&
  want.viewport.height === got.viewport.height &&
  want.viewport.scale === got.viewport.scale;

/** What makes a piece of evidence the same one again, under whatever id. */
const marks = (e: EvidenceFact): string[] => [
  `evidence ${e.id}`,
  ...(e.run ? [`run ${e.run.id}`] : []),
  ...(e.playback ? [`playback ${e.playback}`] : []),
];

/** The evidence named, one for each setup, or why it can't be used. */
function gather(s: ReviewState, given: readonly string[], facts: Facts, build: string): Look['evidence'] | string {
  if (!unique(given)) return 'The same evidence is named twice.';
  const out: Look['evidence'] = {};
  const found: EvidenceFact[] = [];
  for (const one of given) {
    const e = facts.evidence.get(one);
    if (!e || e.id !== one) return `Nightport has no evidence "${one}".`;
    if (e.artifact !== s.plan.artifact) return `"${one}" shows something else, not ${s.plan.artifact}.`;
    if (e.build !== build) return `"${one}" is of another build.`;
    if (e.at > facts.now) return `"${one}" is dated later than now.`;
    if (marks(e).some((m) => s.used.includes(m))) return `"${one}" was used before.`;
    const setup = s.plan.setups.find((x) => !out[x.name] && sameSetup(x, e.setup));
    if (!setup) return `Inconclusive: "${one}" was not made in a setup of this review, or that setup has one already.`;
    out[setup.name] = e;
    found.push(e);
  }
  const lacks = s.plan.setups.filter((x) => !out[x.name]);
  if (lacks.length) return `Nothing shows it in: ${lacks.map((x) => x.name).join(', ')}.`;
  if (found.some((e) => e.run?.checks.some((c) => c.state === 'running' || c.state === 'waiting')))
    return 'A check is still running.';
  if (!unique(found.flatMap((e) => (e.picture ? [e.picture] : [])))) return 'Two setups show the same picture.';
  // One run may answer for several setups: what it checked is not a matter of the window's size.
  return structuredClone(out);
}

/** broken: a check failed, so what was measured beside it counts for nothing. */
type Result = { state: 'holds' | 'fails' | 'missing'; value: number | null; broken?: true };

/** What this check said for this ask: a run of other tests is not about it. */
const answers = (a: ReviewAsk, e: EvidenceFact, id: string) =>
  (e.run?.checks ?? []).filter((c) => c.id === id && c.tests === (NARROWED.has(id) ? a.tests : undefined));

/** One of its checks did it with what it has to be done with. */
const done = (a: ReviewAsk, e: EvidenceFact) =>
  !a.using || a.using === 'none' || a.checks.some((id) => answers(a, e, id).some((c) => c.drove === a.using));

function result(a: ReviewAsk, look: Look): Result {
  const e = look.evidence[a.setup]!;
  if (a.by === 'picture') return { state: e.picture ? 'holds' : 'missing', value: null };
  const states = a.checks.map((id) => {
    const said = answers(a, e, id).map((c) => c.state);
    if (said.includes('failed')) return 'failed';
    return said.length && said.every((x) => x === 'passed') ? 'passed' : null;
  });
  const raw = a.measure && e.measures[a.measure.name];
  const value = typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
  // What failed may have ended before it could be measured: that is a no, and not a gap.
  if (states.includes('failed')) return { state: 'fails', value, broken: true };
  if (states.includes(null) || !done(a, e) || (a.measure && value === null)) return { state: 'missing', value };
  if (!a.measure || value === null) return { state: 'holds', value };
  const { better, target } = a.measure;
  return { state: (better === 'higher' ? value >= target : value <= target) ? 'holds' : 'fails', value };
}

/** How much better `b` is than `a`; negative when it is worse. Rounded, so 0.3 - 0.2 is 0.1. */
const gained = (m: Measure, a: number, b: number) => Number(((m.better === 'higher' ? 1 : -1) * (b - a)).toFixed(9));

function change(a: ReviewAsk, before: Result, after: Result): 'better' | 'same' | 'worse' {
  // A check that broke is worse, however much better the number beside it got.
  if (before.broken || after.broken) return before.broken === after.broken ? 'same' : after.broken ? 'worse' : 'better';
  if (before.state === 'holds' && after.state === 'fails') return 'worse';
  if (before.state === 'fails' && after.state === 'holds') return 'better';
  if (!a.measure || before.value === null || after.value === null) return 'same';
  const by = gained(a.measure, before.value, after.value);
  if (after.state === 'holds') return a.measure.slack !== undefined && -by > a.measure.slack ? 'worse' : 'same';
  if (by > 0 && by >= a.measure.gain) return 'better';
  return by < 0 && -by > (a.measure.slack ?? a.measure.gain) ? 'worse' : 'same';
}

/** Why a look can't be compared, though all of it is there: taken again, it would have come out another way. */
function unsteady(s: ReviewState, look: Look): string | null {
  for (const a of s.plan.asks) {
    const e = look.evidence[a.setup]!;
    if (a.by === 'picture' && e.picture && !e.steady)
      return `Inconclusive: "${e.id}" ${e.steady === null ? 'was taken once' : 'came out another way the second time'}. Let it settle and take it twice.`; // prettier-ignore
    const { value } = result(a, look);
    if (!a.measure || value === null) continue;
    const { name, gain, slack, target } = a.measure;
    const by = Object.hasOwn(e.spread, name) ? e.spread[name]! : a.by === 'speed' ? null : 0;
    if (by === null) return `Inconclusive: ${name} of "${e.id}" was measured once. Measure it again.`;
    // Written so that a spread that is no number counts as one that is too wide.
    if (!(by === 0 || (by < gain && by <= (slack ?? gain) && by <= Math.abs(value - target))))
      return `Inconclusive: ${name} of "${e.id}" came out ${by} apart, too much to tell.`;
  }
  return null;
}

const nums = (l: readonly ReviewAsk[]) => l.map((a) => a.n);

/** How it feels is mine to say, but only over something that ran: its input played back, and a game's frames timed. */
const played = (s: ReviewState, e: EvidenceFact) =>
  !!e.playback &&
  (s.plan.kind !== 'game' ||
    FRAME_MEASURES.some((m) => Number.isFinite(e.measures[m]) && Number.isFinite(e.spread[m])));

/** Asks that lack what they should have been shown with. My own word comes last and is no gap. */
const gaps = (s: ReviewState, look: Look) =>
  s.plan.asks.filter((a) => {
    if (a.about === 'feel') return !played(s, look.evidence[a.setup]!);
    return !mine(a) && result(a, look).state === 'missing';
  });
const failing = (s: ReviewState, look: Look) =>
  s.plan.asks.filter((a) => measured(a) && result(a, look).state === 'fails');

/** Everything a check or a chat can say holds. What is left is mine, or nothing. */
function finished(s: ReviewState, look: Look): Decision {
  const left = nums(s.plan.asks.filter(mine));
  return left.length
    ? stop('yours', `${list(left)} can only be answered by you. The rest holds.`, look.build, left)
    : stop('holds', 'All it had to show holds.', look.build);
}

/** A step forward that isn't there yet: once more, or enough. */
function again(s: ReviewState, look: Look, asks: number[], why: string): ReviewState {
  const next = { ...s, looks: [...s.looks, look], candidate: null };
  return s.fixes.length < MAX_FIXES
    ? { ...next, decision: go('fix', why, asks) }
    : {
        ...next,
        candidate: look,
        decision: stop('attempts', `${why} ${MAX_FIXES} fixes were tried.`, look.build, asks),
      };
}

// ---------- The moves ----------

type Outcome = ReviewState | string;

function baseline(s: ReviewState, given: readonly string[], facts: Facts): Outcome {
  if (facts.build !== s.plan.baseline) return 'The project is not at the build this review starts from.';
  const evidence = gather(s, given, facts, s.plan.baseline);
  if (typeof evidence === 'string') return evidence;
  const early = Object.values(evidence).find((e) => e.at < s.startedAt);
  if (early) return `"${early.id}" is older than this review.`;
  const look: Look = { attempt: 0, build: s.plan.baseline, at: facts.now, evidence, says: [] };
  const shaky = unsteady(s, look);
  if (shaky) return shaky;
  const next = { ...s, looks: [look], used: [...s.used, ...Object.values(evidence).flatMap(marks)] };
  const missing = nums(gaps(s, look));
  if (missing.length)
    return { ...next, decision: stop('missing', `${list(missing)} got no answer, so nothing can be compared.`, look.build, missing) }; // prettier-ignore
  const wrong = nums(failing(s, look));
  if (wrong.length) return { ...next, decision: go('fix', `${list(wrong)} fails. Change one thing for it.`, wrong) };
  // What a person or another chat has to see was asked for because it isn't right: only checks can say it already is.
  if (s.plan.asks.every(measured))
    return { ...next, decision: stop('already', 'All of it holds as it is. Nothing to fix.', look.build) };
  const seen = nums(s.plan.asks.filter((a) => !measured(a)));
  return { ...next, decision: go('fix', `The checks pass. Change one thing for: ${list(seen).toLowerCase()}.`, seen) };
}

function fixed(s: ReviewState, by: string | null, text: string, facts: Facts): Outcome {
  if (s.fixes.length >= MAX_FIXES) return `Only ${MAX_FIXES} fixes. Show the last one.`;
  if (facts.build === s.plan.baseline || s.fixes.some((f) => f.build === facts.build))
    return 'The build is one it had before: nothing new to look at.';
  return {
    ...s,
    // A candidate nobody compared yet was replaced. Its evidence stays used.
    candidate: null,
    fixes: [...s.fixes, { build: facts.build, at: s.now, by, change: text }],
    decision: go('recheck', 'Look at the new build in the same setups.'),
  };
}

function candidate(s: ReviewState, given: readonly string[], facts: Facts): Outcome {
  const fix = s.fixes.at(-1)!;
  if (facts.build !== fix.build) return 'It changed since the fix was reported. Report that change first.';
  const evidence = gather(s, given, facts, fix.build);
  if (typeof evidence === 'string') return evidence;
  const early = Object.values(evidence).find((e) => e.at < fix.at);
  if (early) return `"${early.id}" is older than the fix.`;

  const look: Look = { attempt: s.fixes.length, build: fix.build, at: facts.now, evidence, says: [] };
  const next: ReviewState = {
    ...s,
    candidate: look,
    used: [...s.used, ...Object.values(evidence).flatMap(marks)],
  };
  const before = s.looks.at(-1)!;
  const checks = s.plan.asks.filter(measured);
  const worseThan = (l: Look, a: ReviewAsk) => change(a, result(a, l), result(a, look)) === 'worse';
  // A check that broke needs no steady picture beside it. Anything else does.
  const broke = checks.some((a) => result(a, look).broken && s.looks.some((l) => worseThan(l, a)));
  const shaky = broke ? null : unsteady(s, look);
  if (shaky) return shaky;
  // Against every step so far, so that small losses don't add up unseen.
  const worse = nums(checks.filter((a) => s.looks.some((l) => worseThan(l, a))));
  if (worse.length) return { ...next, decision: stop('regression', `${list(worse)} got worse.`, before.build, worse) };
  const missing = nums(gaps(s, look));
  if (missing.length)
    return { ...next, decision: stop('missing', `${list(missing)} got no answer.`, before.build, missing) };

  const wrong = nums(failing(s, look));
  const better = checks.some((a) => change(a, result(a, before), result(a, look)) === 'better');
  if (wrong.length)
    return better
      ? again(next, look, wrong, `Better, but ${list(wrong).toLowerCase()} still fails.`)
      : { ...next, decision: stop('no-gain', `${list(wrong)} fails as before.`, before.build, wrong) };

  const pictures = s.plan.asks.filter((a) => a.by === 'picture');
  if (!pictures.length) return { ...next, decision: finished(s, look) };
  if (!better && pictures.every((a) => evidence[a.setup]!.picture === before.evidence[a.setup]!.picture))
    return { ...next, decision: stop('no-gain', 'The pictures are the same as before.', before.build, nums(pictures)) };
  return {
    ...next,
    decision: go('review', 'Somebody who did not build it compares before and after.', nums(pictures)),
  };
}

type Verdict = z.infer<typeof VERDICT>;

/**
 * Both looks at one pair turned into one word, or why they don't count. They have to agree in everything: who picks
 * the left one twice picked a side, not a picture.
 */
function verdict(v: Verdict, by: string | null, old: EvidenceFact, now: EvidenceFact, look: Look, facts: Facts) {
  if (v.looks.length !== 2) return `Ask ${v.ask}: it takes two looks, one each way round.`;
  const seen: { newRight: boolean; compared: Compared; holds: boolean; why: string }[] = [];
  for (const l of v.looks) {
    const p = facts.pairs?.get(l.pair);
    if (!p || p.id !== l.pair) return `Nightport showed no pair "${l.pair}".`;
    if (p.shownTo !== by) return `The pair "${l.pair}" was shown to somebody else.`;
    if (p.at < look.at || p.at > facts.now) return `The pair "${l.pair}" was not shown in this review.`;
    const newRight = p.left === old.id && p.right === now.id;
    if (!newRight && !(p.left === now.id && p.right === old.id)) return `"${l.pair}" is not the pair to compare.`;
    const compared = l.better === 'same' ? 'same' : (l.better === 'right') === newRight ? 'better' : 'worse';
    seen.push({ newRight, compared, holds: newRight ? l.right : l.left, why: l.why });
  }
  const [a, b] = [seen[0]!, seen[1]!];
  if (a.newRight === b.newRight) return `Ask ${v.ask}: look at it a second time, the other way round.`;
  if (old.picture === now.picture && seen.some((x) => x.compared !== 'same'))
    return `Ask ${v.ask}: both pictures are the same one, so it is neither better nor worse.`;
  const split = a.compared !== b.compared || a.holds !== b.holds;
  const compared: Compared = split ? 'same' : a.compared;
  return { compared, holds: a.holds && b.holds, split, why: a.why };
}

function review(s: ReviewState, by: string | null, m: Extract<ChatMove, { type: 'review' }>, facts: Facts): Outcome {
  const look = s.candidate!;
  const before = s.looks.at(-1)!;
  if (by !== null && (s.plan.builders.includes(by) || s.fixes.some((f) => f.by === by)))
    return 'Whoever built it can not review it.';
  if (facts.build !== look.build) return 'It changed since this evidence was made. Report that change first.';
  const pictures = s.plan.asks.filter((a) => a.by === 'picture');
  const said = m.verdicts.map((v) => v.ask).sort((a, b) => a - b);
  if (said.join() !== nums(pictures).join()) return `It needs one verdict on each of: ${nums(pictures).join(', ')}.`;

  const says: Said[] = [];
  const split: number[] = [];
  for (const v of m.verdicts) {
    const { setup } = pictures.find((a) => a.n === v.ask)!;
    const one = verdict(v, by, before.evidence[setup]!, look.evidence[setup]!, look, facts);
    if (typeof one === 'string') return one;
    const { split: apart, ...word } = one;
    if (apart) split.push(v.ask);
    says.push({ ask: v.ask, ...word, by, at: s.now });
  }
  const judged: Look = { ...look, says };
  const next: ReviewState = { ...s, candidate: judged };
  const held = (n: number) => s.looks.some((l) => l.says.some((x) => x.ask === n && x.holds));
  // Of a split one nothing is known, so it is no loss either.
  const worse = says.filter((v) => !split.includes(v.ask) && (v.compared === 'worse' || (!v.holds && held(v.ask))));
  if (worse.length)
    return { ...next, decision: stop('regression', `${list(worse.map((v) => v.ask))} got worse: ${worse[0]!.why}`, before.build, worse.map((v) => v.ask)) }; // prettier-ignore
  if (split.length)
    return { ...next, decision: stop('no-gain', `${list(split)}: the other way round it was judged differently, so nothing is known to be better.`, before.build, split) }; // prettier-ignore
  const checks = s.plan.asks.filter(measured);
  const better =
    says.some((v) => v.compared === 'better') ||
    checks.some((a) => change(a, result(a, before), result(a, look)) === 'better');
  if (!better) return { ...next, decision: stop('no-gain', 'No better than before.', before.build, nums(pictures)) };
  const not = says.filter((v) => !v.holds);
  if (!not.length) return { ...next, decision: finished(s, judged) };
  const asks = not.map((v) => v.ask);
  return again(next, judged, asks, `Better, but ${list(asks).toLowerCase()} is not there yet: ${not[0]!.why}`);
}

function say(s: ReviewState, m: Extract<OwnerMove, { type: 'say' }>): Outcome {
  const { reason, keep } = s.decision;
  const ask = s.plan.asks.find((a) => a.n === m.ask);
  if (reason !== 'yours' || !s.candidate) return 'Nothing waits for your word.';
  if (!ask || !mine(ask)) return 'That one is not yours to say.';
  if (m.build !== keep) return 'That was another build.';
  if (ask.by === 'device' && !m.device?.trim()) return 'It needs the device it ran on.';
  const word: Said = { ask: m.ask, holds: m.holds, why: m.why, by: null, at: s.now, ...(m.device ? { device: m.device.trim() } : {}) }; // prettier-ignore
  const look: Look = { ...s.candidate, says: [...s.candidate.says.filter((x) => x.ask !== m.ask), word] };
  const next: ReviewState = { ...s, candidate: look };
  if (!m.holds) return { ...next, decision: stop('rejected', `You said no to ask ${m.ask}: ${m.why}`, look.build, [m.ask]) }; // prettier-ignore
  const left = nums(s.plan.asks.filter((a) => mine(a) && !look.says.some((x) => x.ask === a.n)));
  return left.length
    ? { ...next, decision: stop('yours', `${list(left)} can only be answered by you. The rest holds.`, keep, left) }
    : { ...next, decision: stop('holds', 'All it had to show holds.', keep) };
}

/** Which moves fit which step. Anything else is out of turn. */
const TURN: Record<Exclude<ReviewAction, 'stop'>, readonly ChatMove['type'][]> = {
  inspect: ['baseline', 'cant'],
  fix: ['fixed', 'cant'],
  recheck: ['candidate', 'fixed', 'cant'],
  review: ['review', 'fixed', 'cant'],
};

function apply(s: ReviewState, m: Move, facts: Facts): Outcome {
  const { move } = m;
  if (move.type === 'tick') return s;
  const keep = s.looks.at(-1)?.build ?? null;
  if (move.type === 'say' || move.type === 'cancel') {
    if (m.by.kind !== 'owner') return 'Only you can say that.';
    if (move.type === 'say') return say(s, move);
    return s.decision.action === 'stop' ? 'It ended already.' : { ...s, decision: stop('cancelled', 'You stopped it.', keep) }; // prettier-ignore
  }
  if (s.decision.action === 'stop') return 'It ended already.';
  if (!TURN[s.decision.action].includes(move.type)) return `Not now. Next is: ${s.decision.action}.`;
  const by = m.by.kind === 'chat' ? m.by.id : null;
  switch (move.type) {
    case 'baseline':
      return baseline(s, move.evidence, facts);
    case 'fixed':
      return fixed(s, by, move.change, facts);
    case 'candidate':
      return candidate(s, move.evidence, facts);
    case 'review':
      return review(s, by, move, facts);
    case 'cant':
      return { ...s, decision: stop('missing', `It can't go on: ${move.why}`, keep, s.decision.asks) };
  }
}

/** Ends that speak for a build. Past the budget none of them counts. */
const GOOD: readonly StopReason[] = ['holds', 'already', 'yours', 'attempts'];

/** One move. The state that was given stays as it was. */
export function stepReview(state: ReviewState, m: Move, facts: Facts): Stepped {
  const over = state.decision.action === 'stop';
  const s: ReviewState = {
    ...state,
    now: Math.max(state.now, facts.now),
    moves: state.moves + (over || m.move.type === 'tick' ? 0 : 1),
  };
  const got = apply(s, m, facts);
  const refused = typeof got === 'string' ? got : null;
  // Nothing goes on after the end, so nothing is counted either.
  if (over)
    return {
      state: typeof got === 'string' || m.move.type === 'tick' ? state : got,
      accepted: refused === null,
      refused,
    };
  let next = typeof got === 'string' ? { ...s, refused: s.refused + 1 } : got;
  if (refused === null && m.move.type !== 'tick') next = { ...next, refused: 0 };

  const { budget } = next.plan;
  const time = next.now - next.startedAt;
  // Written so that spending that is no number counts as too much.
  const past = !(time <= budget.ms) ? 'the time' : !(facts.spent <= budget.spend) ? 'what it may spend' : null;
  if (past && next.decision.reason !== null && GOOD.includes(next.decision.reason)) {
    // It came too late to count. That something broke is still worth knowing, and stays.
    const keep = (state.looks.at(-1) ?? next.looks[0])?.build ?? null;
    next = { ...next, decision: stop('budget', `It went over ${past} before it was done.`, keep, next.decision.asks) };
  } else if (next.decision.action !== 'stop') {
    // A move that ends it right at the limit still counts. One that leaves more to do has nothing left to do it with.
    const keep = (past ? state.looks.at(-1) : next.looks.at(-1))?.build ?? next.looks[0]?.build ?? null;
    const out =
      past ??
      (time === budget.ms
        ? 'the time'
        : facts.spent === budget.spend
          ? 'what it may spend'
          : next.moves >= budget.moves
            ? 'its moves'
            : null);
    if (next.refused >= MAX_REFUSED)
      next = { ...next, decision: stop('missing', `Nothing usable came ${MAX_REFUSED} times: ${refused}`, keep, next.decision.asks) }; // prettier-ignore
    else if (out) next = { ...next, decision: stop('budget', `It used up ${out}.`, keep, next.decision.asks) };
  }
  return { state: next, accepted: refused === null, refused };
}

// ---------- For the page ----------

/** How each ask stands, in the words of a game's proof: proofVerdict() and evidenceSummary() take it as it is. */
export function reviewPoints(s: ReviewState): (Pick<ProofPoint, 'n' | 'what' | 'by' | 'state' | 'says' | 'who'> & {
  /** Said beside the ask: a picture that holds is about looks, whatever the words of the ask promise. */
  about: AskAbout;
  before: number | null;
  after: number | null;
})[] {
  const shown = s.candidate ?? s.looks.at(-1) ?? null;
  const first = s.looks[0];
  // A fix nobody looked at yet: what was shown is about the build before it.
  const old = s.fixes.length > 0 && shown !== null && shown.attempt < s.fixes.length;
  return s.plan.asks.map((a) => {
    const word = shown?.says.find((x) => x.ask === a.n);
    const got = shown && !mine(a) ? result(a, shown) : null;
    let state: ProofState;
    if (mine(a)) state = word ? (word.holds ? 'holds' : 'fails') : 'yours';
    else if (!got || got.state === 'missing') state = 'missing';
    else if (a.by === 'picture') state = word ? (word.holds ? 'holds' : 'fails') : 'look';
    else state = got.state;
    if (old && (state === 'holds' || state === 'fails' || state === 'look')) state = 'old';
    return {
      n: a.n,
      what: a.what,
      about: a.about,
      by: a.by,
      state,
      says: word
        ? word.by === null
          ? 'me'
          : 'chat'
        : measured(a) && got && got.state !== 'missing'
          ? 'measured'
          : null,
      who: word?.by ?? null,
      before: first && !mine(a) ? result(a, first).value : null,
      after: shown && shown !== first ? (got?.value ?? null) : null,
    };
  });
}
