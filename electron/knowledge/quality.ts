import type { GameStatus } from '../shared/game';
import type { ProofPoint, ProofState, ProofView, ProofWay } from '../shared/proof';
import type { VerifyCheck, VerifyResult, VerifyRun } from '../shared/verification';
import { WORKSPACES, type WorkspaceId } from '../shared/workspace';

// Count only current evidence. Preserve owner decisions and unavailable checks separately.
export function evidenceSummary(points: readonly { state: ProofState }[]): string {
  if (!points.length) return 'No evidence requested';
  const counts = { verified: 0, failed: 0, missing: 0, outdated: 0, blocked: 0, review: 0, owner: 0 };
  const labels: Record<ProofState, keyof typeof counts> = {
    holds: 'verified',
    fails: 'failed',
    missing: 'missing',
    old: 'outdated',
    skipped: 'blocked',
    look: 'review',
    yours: 'owner',
  };
  for (const point of points) counts[labels[point.state]]++;
  const names = { review: 'awaiting review', owner: 'awaiting your decision' };
  return Object.entries(counts)
    .filter(([, n]) => n)
    .map(([key, n]) => n + ' ' + (key === 'owner' || key === 'review' ? names[key] : key))
    .join(', ');
}

// ---------- Before a sign-off ----------

/**
 * partial: what ran passed, and some of its tests didn't run. unknown: it passed, and nobody can tell whether files
 * changed since.
 */
export type FinishState = 'failed' | 'blocked' | 'missing' | 'partial' | 'outdated' | 'unknown' | 'review' | 'owner';
/** The order they are worth looking at. */
const ORDER: readonly FinishState[] = [
  'failed',
  'blocked',
  'missing',
  'partial',
  'outdated',
  'unknown',
  'review',
  'owner',
];

/** Something that isn't shown yet: what, how it stands and what to do about it. */
export interface FinishItem {
  id: string;
  state: FinishState;
  what: string;
  /** Where in the project, for one of its own checks. */
  folder?: string;
  /** The piece of work it belongs to; '' for the project's own checks. */
  work: string;
  why: string;
  next: string;
}

/** A question for a person. Nightport has no answer to it, and never counts it as one. */
export interface FinishPrompt {
  id: 'look' | 'device' | 'usability' | 'criteria';
  title: string;
  ask: string;
}

export interface FinishReview {
  open: FinishItem[];
  /** What is shown and still stands. */
  verified: number;
  prompts: FinishPrompt[];
}

export interface FinishFacts {
  /** What the project's work has to show. */
  proofs: readonly ProofView[];
  /** A game's checks as they stand. */
  game: Pick<GameStatus, 'info' | 'latest' | 'changed' | 'runs'> | null;
  /** The checks another project brings along (null: they couldn't be read), and what they found. */
  own: { checks: readonly VerifyCheck[] | null; more: number; runs: readonly VerifyRun[] } | null;
  /** The kinds of project it was set up as. */
  workspaces: readonly WorkspaceId[];
}

const POINT: Record<Exclude<ProofState, 'holds'>, FinishState> = {
  fails: 'failed',
  missing: 'missing',
  old: 'outdated',
  skipped: 'blocked',
  look: 'review',
  yours: 'owner',
};
const SHOW: Record<ProofWay, string> = {
  run: 'Run the checks it names.',
  picture: 'Its builder shows a new picture of it running.',
  speed: 'Its builder measures the frame times and shows the file.',
  device: 'Run it on the real device and show what came of it.',
  person: 'Try it, and answer under its task.',
};

function pointNext(p: ProofPoint): string {
  if (p.state === 'fails') return `Fix it first. ${SHOW[p.by]}`;
  if (p.state === 'old') return `It has to be shown as it is now. ${SHOW[p.by]}`;
  if (p.state === 'look') return "Look at it and answer, or ask a chat that didn't build it to look.";
  if (p.state === 'yours') return SHOW.person;
  if (p.state === 'skipped')
    return "Clear what is in the way, or check it yourself and answer. Until then it isn't shown.";
  return SHOW[p.by];
}

/** Work that is going on, or accepted and still waiting for my word. */
const current = (v: ProofView) => v.endedAt === null || (v.task !== null && v.points.some((p) => p.state === 'yours'));

/** What only playing a Roblox game shows: Nightport has no check for it. */
const PLAYED: ReadonlySet<string> = new Set(['tests', 'playtests', 'start']);
const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
const since = (n: number) => `${count(n, 'file')} changed since it ran`;
const CANT_TELL = 'Nobody can tell whether files changed since';
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const WHY_SKIPPED =
  'Find out why they were skipped, and run them where they can run. If that is fine, it is yours to say.';
const UNKNOWN = 'It passed, but nobody can tell whether files changed since';

type Draft = Omit<FinishItem, 'work'> & { work?: string };

function gameItems(game: NonNullable<FinishFacts['game']>, points: readonly ProofPoint[]): [Draft[], number] {
  const { info, latest, changed, runs } = game;
  const roblox = info!.engine === 'roblox';
  const items: Draft[] = [];
  let verified = 0;
  for (const c of info!.checks) {
    if (roblox && PLAYED.has(c.id)) continue;
    const add = (state: FinishState, why: string, next: string) =>
      // A task's own point says the same already.
      points.some(
        (p) =>
          p.by === 'run' &&
          p.checks.includes(c.id) &&
          p.state !== 'holds' &&
          POINT[p.state] === (state === 'partial' ? 'missing' : state),
      ) || items.push({ id: `game:${c.id}`, state, what: c.title, why, next });
    const last = latest.find((l) => l.id === c.id);
    // A try that didn't get to an answer says nothing, however well the one before it went.
    const tried = runs
      .filter((r) => !r.copy && r.endedAt !== null)
      .flatMap((r) => r.checks.filter((x) => x.id === c.id).map((x) => ({ ...x, on: r.startedAt })))
      .sort((a, b) => b.on - a.on)[0];
    const n = changed[c.id];
    if (last?.state === 'failed')
      add(
        'failed',
        n ? `${last.summary}. ${cap(since(n))}` : last.summary,
        n ? `Run ${c.title} again first: it may be fixed.` : `Fix what it found, then run ${c.title} again.`,
      );
    else if (c.blocked) {
      if (c.quick || last)
        add('blocked', c.blocked, "Set up what it needs, then run it. It hasn't passed until it ran.");
    } else if (tried?.state === 'blocked' || tried?.state === 'stopped')
      add('blocked', tried.summary || "It didn't finish", `Clear that, then run ${c.title} again.`);
    else if (!last) {
      // The long ones count once somebody ran them, or a task asks for them.
      if (c.quick) add('missing', "It hasn't run yet", `Run ${c.title} below.`);
    } else {
      const left = last.ran?.left ?? 0;
      const some = last.partly
        ? `${last.summary}. Only some of the tests ran`
        : left
          ? `${last.ran!.passed} passed, and ${left} of ${count(last.ran!.passed + left, 'test')} didn't run`
          : '';
      if (n) add('outdated', `It passed, and ${since(n)}${some ? `. ${some}` : ''}`, `Run ${c.title} again.`);
      else if (some)
        add('partial', n === 0 ? some : `${some}. ${CANT_TELL}`, last.partly ? 'Run all of them.' : WHY_SKIPPED);
      else if (n === 0) verified++;
      else add('unknown', UNKNOWN, 'Run it again right before you sign off.');
    }
  }
  return [items, verified];
}

/** ". 9 of 10 tests were skipped"; '' when it says of none. */
const skipped = ({ tests }: Pick<VerifyResult, 'tests'>) =>
  tests?.skipped
    ? `. ${tests.skipped} of ${count(tests.passed + tests.failed + tests.skipped, 'test')} ${tests.skipped === 1 ? 'was' : 'were'} skipped`
    : '';

function ownItems({ checks, more, runs }: NonNullable<FinishFacts['own']>): [Draft[], number] {
  const items: Draft[] = [];
  let verified = 0;
  const HERE = 'Run it under Project checks below.';
  if (!checks || !checks.length)
    items.push({
      id: 'own:none',
      state: 'missing',
      what: 'Type check, lint, tests or build',
      why: checks ? 'Nightport found none in this project' : "Nightport couldn't look for them",
      next: checks
        ? 'Add a test for what matters most, or check the main job by hand.'
        : 'Look under Project checks below.',
    });
  const wanted = (c: VerifyCheck) =>
    c.selected || checks!.find((x) => x.kind === c.kind && !checks!.some((y) => y.kind === c.kind && y.selected)) === c;
  for (const c of checks ?? []) {
    const add = (state: FinishState, why: string, next: string) =>
      items.push({ id: `own:${c.id}`, state, what: c.title, folder: c.folder, why, next });
    const tries = runs.flatMap((r) => r.checks.filter((x) => x.id === c.id).map((x) => ({ ...x, on: r.startedAt })));
    tries.sort((a, b) => b.on - a.on);
    const ended = tries.filter((t) => t.state !== 'waiting' && t.state !== 'running');
    const last = ended.find((t) => t.state === 'passed' || t.state === 'failed');
    if (last?.state === 'failed')
      add(
        'failed',
        last.changed ? `${last.summary}. ${cap(since(last.changed))}` : last.summary,
        last.changed ? 'Run it again first: it may be fixed.' : 'Fix what it found, then run it again below.',
      );
    else if (c.blocked) add('blocked', c.blocked, "Set up what it needs, then run it. It hasn't passed until it ran.");
    else if (ended[0] && ended[0] !== last) add('blocked', ended[0].summary || "It didn't finish", HERE);
    else if (!last) {
      if (wanted(c))
        add(
          'missing',
          "It hasn't run yet",
          c.warnings.length ? `${HERE} It may do more than check: look first.` : HERE,
        );
    } else if (last.command !== c.command)
      add('outdated', `It passed, and it runs something else now${skipped(last)}`, HERE);
    else if (last.changed)
      add(
        'outdated',
        `It passed, and ${last.touched?.length ? `${count(last.changed, 'file')} changed while or after it ran` : since(last.changed)}${skipped(last)}`,
        last.touched?.length
          ? 'Run it again below. If it writes those files itself, keep them out of git.'
          : 'Run it again below.',
      );
    else if (last.tests?.skipped)
      add(
        'partial',
        `${last.tests.passed} passed${skipped(last)}${last.changed === 0 ? '' : `. ${CANT_TELL}`}`,
        WHY_SKIPPED,
      );
    else if (last.changed === 0) verified++;
    else add('unknown', UNKNOWN, 'Run it again right before you sign off.');
  }
  if (more)
    items.push({
      id: 'own:more',
      state: 'unknown',
      what: `${count(more, 'more check')} of this project`,
      why: "They aren't listed here, so nothing is said about them",
      next: 'Run them yourself.',
    });
  return [items, verified];
}

const SEEN: ReadonlySet<WorkspaceId> = new Set([
  'desktop',
  'mobile',
  'web',
  'saas',
  'game',
  'mobile-game',
  'vr',
  'roblox',
]);
const PLAY: ReadonlySet<WorkspaceId> = new Set(['game', 'mobile-game', 'vr', 'roblox']);

function promptsFor(kinds: readonly WorkspaceId[], work: readonly ProofView[], phone: boolean): FinishPrompt[] {
  const has = (...ids: WorkspaceId[]) => ids.some((id) => kinds.includes(id));
  const prompts: FinishPrompt[] = [];
  const names = work.slice(0, 2).map((v) => `"${v.title}"`);
  const brief = names.length ? `what you asked for in ${names.join(' and ')}` : 'what you asked for';
  if (kinds.some((k) => SEEN.has(k)))
    prompts.push({
      id: 'look',
      title: 'Does it look like yours?',
      ask: `Put it next to ${brief}. Name what is visibly off before anybody picks an effect to fix it. Would you still know whose it is with the name covered?`,
    });
  // A task that asks for the device says itself how that stands.
  const asked = work.length > 0 && work.every((v) => v.points.some((p) => p.by === 'device'));
  if ((phone || has('mobile', 'mobile-game', 'vr')) && !asked)
    prompts.push({
      id: 'device',
      title: 'Has it run on the real device?',
      ask: has('vr')
        ? 'Wear the headset, seated and standing. A simulator says nothing about comfort, reach or tracking.'
        : 'Hold it in one hand, turn it, leave the app and come back. An emulator says nothing about heat, reach or a slow network.',
    });
  if (kinds.some((k) => SEEN.has(k)))
    prompts.push({
      id: 'usability',
      title: 'Can somebody new use it?',
      ask: kinds.some((k) => PLAY.has(k))
        ? 'Let somebody play who has never seen it, and say nothing. Where do they stop, and do they know what to do next?'
        : 'Give somebody who has never seen it the main job, and say nothing. Where do they stop? Then try it by keyboard and with large text.',
    });
  else if (has('tools'))
    prompts.push({
      id: 'usability',
      title: 'Can somebody new use it?',
      ask: 'Give somebody only the help text and the main job. Where do they stop, and does an error say what to do?',
    });
  const criteria = WORKSPACES.filter((w) => kinds.includes(w.id)).flatMap((w) => w.checks);
  if (criteria.length)
    prompts.push({
      id: 'criteria',
      title: 'What this kind of project is checked for',
      ask: `${[...new Set(criteria)].join(', ')}. Nightport has no result for these: try each one, or have a task show it.`,
    });
  return prompts;
}

/**
 * What isn't shown yet and what only a person can judge, from what was measured, seen and said. Null when there is
 * nothing to go by: no game and no workspace, or a Roblox game whose checks are off. It decides nothing: a task is
 * accepted as before.
 */
export function finishReview({ proofs, game, own, workspaces }: FinishFacts): FinishReview | null {
  const info = game?.info ?? null;
  const roblox = info?.engine === 'roblox';
  if (roblox && !info.checks.some((c) => !c.blocked)) return null;
  // Without its game turned on, nothing here speaks of Roblox.
  const kinds = new Set(workspaces.filter((w) => w !== 'roblox' || roblox));
  if (info && ![...kinds].some((k) => PLAY.has(k))) kinds.add(roblox ? 'roblox' : 'game');
  if (info?.vr) kinds.add('vr');
  if (!info && !kinds.size) return null;

  const work = proofs.filter(current);
  // An accepted one is over but for my own word.
  const points = work.flatMap((v) =>
    v.points.filter((p) => v.endedAt === null || p.state === 'yours').map((p) => ({ v, p })),
  );
  const items: FinishItem[] = points.flatMap(({ v, p }) =>
    p.state === 'holds' && !p.unsure
      ? []
      : {
          id: `proof:${v.id}:${p.n}`,
          state: p.state === 'holds' ? ('unknown' as const) : POINT[p.state],
          what: p.what,
          work: v.title,
          why: p.state === 'holds' ? 'It was shown, but nobody can tell whether files changed since' : p.why,
          next: p.state === 'holds' ? 'Show it again right before you sign off.' : pointNext(p),
        },
  );
  let verified = points.length - items.length;
  const [drafts, more] = info
    ? gameItems(
        game!,
        points.map(({ p }) => p),
      )
    : own
      ? ownItems(own)
      : [[], 0];
  verified += more;
  items.push(...drafts.map((d) => ({ work: '', ...d })));
  const open = ORDER.flatMap((s) => items.filter((i) => i.state === s));
  return { open, verified, prompts: promptsFor([...kinds], work, Boolean(info?.android)) };
}

export const FINISH_WORDS: Record<FinishState, string> = {
  failed: 'Failed',
  blocked: "Couldn't run",
  missing: 'Not shown yet',
  partial: 'Only partly run',
  outdated: 'Changed since',
  unknown: 'Maybe out of date',
  review: 'Waits for a look',
  owner: 'Waits for you',
};

/** One line for all of it. It never says that the work is good: that is for a person. */
export function finishLine({ open, verified }: Pick<FinishReview, 'open' | 'verified'>): string {
  const shown = verified ? `${verified} shown and still current` : 'Nothing is shown yet';
  if (!open.length) return verified ? `${shown}, nothing else open. The rest is for a person to judge` : shown;
  return `${open.length} still open. ${shown}`;
}

/** The open ones for a chat to work on. What waits for me isn't its job. */
export function finishWords(open: readonly FinishItem[]): string {
  const rows = open.filter((i) => i.state !== 'owner');
  return [
    "These aren't shown yet for this project. Take them one by one: fix what is wrong, then show it as it is now. One that can't run here isn't passed: say what is in the way and what I have to do.",
    '',
    ...rows.map(
      (i) =>
        `- ${i.work ? `${i.work}: ` : ''}${i.what}${i.folder ? ` in ${i.folder}` : ''} (${FINISH_WORDS[i.state].toLowerCase()}). ${i.why.replace(/[.!?]$/, '')}. ${i.next}`,
    ),
  ].join('\n');
}
