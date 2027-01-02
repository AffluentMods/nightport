// A game project's Checks: what its own engine says about it. Each check with what it found last, by file and line,
// whether the game changed since, and a way to hand the errors to a chat. Above them what the work has to show
// (GameProofs.tsx), when anything does. First of all what is still open before a sign-off, here for every project that is
// set up as something: one that is no game has its own checks in place of an engine's.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Project } from '../../electron/shared/types';
import {
  ENGINE_NAMES,
  type GameCheck,
  type GameCheckId,
  type GameCheckResult,
  type GameProblem,
  type GameRun,
  type GameStatus,
  runState,
} from '../../electron/shared/game';
import {
  type FinishFacts,
  type FinishItem,
  type FinishState,
  FINISH_WORDS,
  finishLine,
  finishReview,
  finishWords,
} from '../../electron/knowledge/quality';
import type { ProofView } from '../../electron/shared/proof';
import type { WorkspaceId } from '../../electron/shared/workspace';
import { api, unwrap } from '../api';
import { formatWhen } from '../format';
import { WorkspaceChecks } from '../gameStudio/WorkspaceChecks';
import { useRedactor } from '../recording';
import { AdoptionPanel, useRobloxState } from '../roblox/AdoptionPanel';
import { KnowledgePanel } from '../roblox/KnowledgePanel';
import { GameProofs } from './GameProofs';
import { Icon, type IconName } from './Icon';
import './studio.css';
import './project-overview.css';
import './checks.css';

const when = (ms: number) => formatWhen(new Date(ms).toISOString().slice(0, 19)).replace(/^Just/, 'just');

/** "41 seconds", "3 minutes". */
export function tookWords(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 90) return `${s} ${s === 1 ? 'second' : 'seconds'}`;
  const m = Math.round(s / 60);
  return `${m} minutes`;
}

/** The project's checks, read again whenever they change. Null until they are read, or when it is no game. */
export function useGameStatus(projectId: number | null): {
  status: GameStatus | null;
  show(s: GameStatus): void;
  again(): void;
} {
  const [status, setStatus] = useState<GameStatus | null>(null);
  const mine = useRef(projectId);
  mine.current = projectId;
  const asked = useRef(0);
  const shown = useRef(0);
  const again = useCallback(() => {
    if (projectId === null) return;
    const n = ++asked.current;
    void unwrap(api.games.status({ projectId }))
      .then((s) => {
        // A run tells of every step, and each reading asks git: a slow one that ends last says how it stood before.
        if (mine.current !== projectId || n < shown.current) return;
        shown.current = n;
        setStatus(s);
      })
      .catch(() => undefined);
  }, [projectId]);
  // What an action answered, and then how it stands by now.
  const show = useCallback(
    (s: GameStatus) => {
      shown.current = ++asked.current;
      setStatus(s);
      again();
    },
    [again],
  );
  useEffect(() => {
    setStatus(null);
    again();
    const off = api.games.onChanged((id) => id === projectId && again());
    // Files change without telling us: read again when I come back to the window.
    window.addEventListener('focus', again);
    return () => {
      off();
      window.removeEventListener('focus', again);
    };
  }, [again, projectId]);
  return { status, show, again };
}

/** The game whose checks run now, in any project or chat's copy: only one's do at a time. */
export function useRunningChecks(): number | null {
  const [running, setRunning] = useState<number | null>(null);
  useEffect(() => {
    let asked = 0;
    const ask = () => {
      const mine = ++asked;
      void unwrap(api.games.running())
        .then((projectId) => mine === asked && setRunning(projectId))
        .catch(() => undefined);
    };
    ask();
    const off = api.games.onChanged(ask);
    return () => {
      asked = -1;
      off();
    };
  }, []);
  return running;
}

/** What only a game that runs can show. Nightport doesn't work in Roblox Studio for a game yet. */
const PLAYED: ReadonlySet<GameCheckId> = new Set(['tests', 'playtests', 'start']);
/** A Roblox game's checks that read its files, and those of them that can't run now. */
const readsFiles = (checks: readonly GameCheck[]) => checks.filter((c) => !PLAYED.has(c.id));

/** One line for all of it: what to know before anything else. */
export function checksWords(s: GameStatus): { text: string; tone: 'ok' | 'bad' | 'plain' } {
  if (s.running) {
    const on = s.running.checks.find((c) => c.state === 'running');
    if (s.waitsFor) return { text: `Waiting for the checks of ${s.waitsFor}`, tone: 'plain' };
    return { text: on ? `Checking now: ${on.title}` : 'Starting the checks', tone: 'plain' };
  }
  const roblox = s.info?.engine === 'roblox';
  const reads = roblox ? readsFiles(s.info!.checks) : [];
  const cant = reads.filter((c) => c.blocked).length;
  if (roblox && !reads.length) return { text: 'Roblox checks are off for this project', tone: 'plain' };
  // The file check needs no tool: when even that can't run, it isn't the game that was turned on.
  if (roblox && cant === reads.length) return { text: "This isn't the game you turned on", tone: 'bad' };
  if (!s.latest.length) return { text: 'Not checked yet', tone: 'plain' };
  const bad = s.latest.filter((c) => c.state === 'failed');
  if (bad.length)
    return {
      text: bad.length === 1 ? `${bad[0]!.title} found problems` : `${bad.length} checks found problems`,
      tone: 'bad',
    };
  const changed = Math.max(0, ...s.latest.map((c) => s.changed[c.id] ?? 0));
  if (changed)
    return { text: `Passed, but ${changed} ${changed === 1 ? 'file' : 'files'} changed since`, tone: 'plain' };
  if (roblox)
    return {
      text: `The files checked so far pass${cant ? `, and ${cant} ${cant === 1 ? "check can't" : "checks can't"} run yet` : ''}. It wasn't played`,
      tone: 'ok',
    };
  return { text: 'Everything checked so far passes', tone: 'ok' };
}

const MARKS: Record<GameCheckResult['state'] | 'never', { icon: IconName; word: string; tone: string }> = {
  passed: { icon: 'check', word: 'Passed', tone: 'is-ok' },
  failed: { icon: 'alert', word: 'Failed', tone: 'is-bad' },
  running: { icon: 'refresh', word: 'Running', tone: 'is-running' },
  waiting: { icon: 'clock', word: 'Waiting', tone: '' },
  blocked: { icon: 'alert', word: "Couldn't run", tone: 'is-warn' },
  stopped: { icon: 'stop', word: 'Stopped', tone: '' },
  never: { icon: 'clock', word: 'Not run', tone: '' },
};

/** Problems shown before "Show all". */
const FIRST = 6;

function Problems({ problems, more }: { problems: GameProblem[]; more: number }) {
  const [all, setAll] = useState(false);
  const shown = all ? problems : problems.slice(0, FIRST);
  return (
    <div className="check-problems">
      <ul>
        {shown.map((p, i) => (
          <li key={i} className={p.kind === 'error' ? 'is-error' : 'is-warning'}>
            <span className="check-where">
              {p.file ? `${p.file}${p.line ? `, line ${p.line}` : ''}` : p.kind === 'error' ? 'Error' : 'Warning'}
            </span>
            <span className="check-text">{p.text}</span>
          </li>
        ))}
      </ul>
      {problems.length > FIRST && (
        <button type="button" className="ghost small" onClick={() => setAll((v) => !v)}>
          {all ? 'Show fewer' : `Show all ${problems.length}`}
        </button>
      )}
      {more > 0 && (all || problems.length <= FIRST) && (
        <p className="studio-note">{more} more are in what the engine wrote.</p>
      )}
    </div>
  );
}

function CheckRow({
  check,
  result,
  live,
  changed,
  logOf,
  busy,
  part,
  onRun,
  onError,
}: {
  check: GameCheck;
  /** Its newest answer, passed or failed. */
  result: GameCheckResult | null;
  /** Its place in the run going on, or how it ended in the last one. */
  live: GameCheckResult | null;
  changed: number | null;
  logOf: string | null;
  busy: boolean;
  /** It stands under a heading of its own; the word for one that can't run there. */
  part?: string;
  onRun(): void;
  onError(message: string): void;
}) {
  const [log, setLog] = useState<string | null>(null);
  useEffect(() => setLog(null), [logOf]);
  const Title = part === undefined ? 'h2' : 'h3';
  const showing =
    live && (live.state === 'running' || live.state === 'waiting' || live.state === 'blocked') ? live : result;
  const state = check.blocked ? 'blocked' : (showing?.state ?? 'never');
  // Passed over because the code doesn't compile: that row says so already, this one stays quiet.
  const passedOver = !check.blocked && state === 'blocked' && Boolean(showing?.summary.startsWith('Not run'));
  const mark = passedOver ? MARKS.never : MARKS[state];
  const said = showing?.summary.replace(/^Not run: t/, 'T');
  const line =
    check.blocked ?? (said && state !== 'running' && state !== 'waiting' ? `${said.replace(/\.$/, '')}.` : check.about);
  const problems = showing === result ? (result?.problems ?? []) : [];
  const toggleLog = async () => {
    if (log !== null) return setLog(null);
    if (!logOf) return;
    try {
      setLog((await unwrap(api.games.log({ runId: logOf, check: check.id }))) ?? 'Nothing was kept of it.');
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <li className="check-row" data-testid={`check-${check.id}`} data-state={state}>
      <div className="check-head">
        <span className={`check-mark ${mark.tone}`}>
          <Icon name={mark.icon} size={18} />
        </span>
        <div className="check-main">
          <div className="check-title">
            <Title>{check.title}</Title>
            <span className={`check-state ${mark.tone}`}>{(check.blocked && part) || mark.word}</span>
          </div>
          <p className="check-line">{line}</p>
          {showing && showing === result && result.startedAt && (
            <p className="check-when">
              {when(result.startedAt)}
              {result.ms ? `, took ${tookWords(result.ms)}` : ''}
              {changed ? (
                <span className="is-warn">{` · ${changed} ${changed === 1 ? 'file' : 'files'} changed since`}</span>
              ) : null}
            </p>
          )}
        </div>
        <div className="check-actions">
          {logOf && showing === result && (
            <button type="button" className="ghost small" onClick={() => void toggleLog()} aria-expanded={log !== null}>
              {log === null ? 'Show the log' : 'Hide the log'}
            </button>
          )}
          {/* Under a heading that says why it can't, a button that never works only gets in the way. */}
          {!(check.blocked && part) && (
            <button
              type="button"
              className="secondary small"
              disabled={busy || check.blocked !== null}
              onClick={onRun}
              aria-label={`Run ${check.title}`}
              data-testid={`check-run-${check.id}`}
            >
              Run
            </button>
          )}
        </div>
      </div>
      {problems.length > 0 && <Problems problems={problems} more={result?.more ?? 0} />}
      {log !== null && (
        <pre className="check-log" tabIndex={0} aria-label={`What the engine wrote in ${check.title}`}>
          {log}
        </pre>
      )}
    </li>
  );
}

/** What the project was set up as; null until it is read. */
function useWorkspaces(projectId: number): readonly WorkspaceId[] | null {
  const [kinds, setKinds] = useState<readonly WorkspaceId[] | null>(null);
  useEffect(() => {
    let live = true;
    const read = () =>
      void unwrap(api.gameStudio.status({ projectId }))
        .then((s) => live && setKinds(s.workspaces ?? []))
        .catch(() => live && setKinds((was) => was ?? []));
    setKinds(null);
    read();
    const off = api.gameStudio.onChanged((id) => id === projectId && read());
    return () => {
      live = false;
      off();
    };
  }, [projectId]);
  return kinds;
}

/** What the project's work has to show; null until it is read. */
function useProofsRead(projectId: number): readonly ProofView[] | null {
  const [proofs, setProofs] = useState<readonly ProofView[] | null>(null);
  useEffect(() => {
    let asked = 0;
    const read = () => {
      const mine = ++asked;
      void unwrap(api.games.proofs({ projectId }))
        .then((p) => mine === asked && setProofs(p))
        .catch(() => undefined);
    };
    setProofs(null);
    read();
    const off = api.games.onChanged((id) => id === projectId && read());
    window.addEventListener('focus', read);
    return () => {
      asked = -1;
      off();
      window.removeEventListener('focus', read);
    };
  }, [projectId]);
  return proofs;
}

/** The checks a project that is no game brings along, and what they found. Looking for them starts none. */
function useOwnChecks(projectId: number, on: boolean): FinishFacts['own'] {
  const [own, setOwn] = useState<FinishFacts['own']>(null);
  useEffect(() => {
    setOwn(null);
    if (!on) return;
    let live = true;
    let asked = 0;
    const read = async () => {
      const mine = ++asked;
      const [plan, runs] = await Promise.all([
        unwrap(api.verification.preview({ projectId })).catch(() => null),
        unwrap(api.verification.runs({ projectId })).catch(() => []),
      ]);
      if (plan) void api.verification.dismiss({ planId: plan.id }).catch(() => undefined);
      if (live && mine === asked) setOwn({ checks: plan?.checks ?? null, more: plan?.more ?? 0, runs });
    };
    const again = () => void read();
    again();
    const off = api.verification.onChanged((id) => id === projectId && again());
    window.addEventListener('focus', again);
    return () => {
      live = false;
      off();
      window.removeEventListener('focus', again);
    };
  }, [projectId, on]);
  return own;
}

const OPEN_MARKS: Record<FinishState, { icon: IconName; tone: string }> = {
  failed: { icon: 'alert', tone: 'is-bad' },
  blocked: { icon: 'alert', tone: 'is-warn' },
  missing: { icon: 'clock', tone: '' },
  partial: { icon: 'alert', tone: 'is-warn' },
  outdated: { icon: 'refresh', tone: 'is-warn' },
  unknown: { icon: 'refresh', tone: 'is-warn' },
  review: { icon: 'eye', tone: 'is-waiting' },
  owner: { icon: 'user', tone: 'is-waiting' },
};

/** What isn't shown yet, with what to do about each, and what only a person can judge. It accepts nothing. */
function FinishCard({
  projectId,
  game,
  own,
  workspaces,
  onHelp,
}: Pick<FinishFacts, 'game' | 'own' | 'workspaces'> & { projectId: number; onHelp(words: string): void }) {
  const r = useRedactor();
  const proofs = useProofsRead(projectId);
  const [all, setAll] = useState(false);
  // Before they are read it would say that nothing is open.
  const review = proofs && finishReview({ proofs, game, own, workspaces });
  if (!review) return null;
  const { open, prompts } = review;
  const forChat = open.filter((i) => i.state !== 'owner');
  const row = (i: FinishItem) => (
    <li key={i.id} className="proof-point" data-testid={`finish-${i.id}`} data-state={i.state}>
      <span className={`check-mark ${OPEN_MARKS[i.state].tone}`}>
        <Icon name={OPEN_MARKS[i.state].icon} size={18} />
      </span>
      <div className="check-main">
        <div className="check-title">
          <h3>
            {r.text(i.what)}
            {i.folder && !r.on ? ` in ${i.folder}` : ''}
          </h3>
          <span className={`check-state ${OPEN_MARKS[i.state].tone}`}>{FINISH_WORDS[i.state]}</span>
        </div>
        {/* A project's own check can name anything in what it wrote. */}
        {!(r.on && i.id.startsWith('own:')) && (
          <p className="check-line proof-facts">{r.text(i.why).replace(/[.!?]$/, '')}.</p>
        )}
        <p className="check-line">{r.text(i.next)}</p>
        {i.work && <p className="check-when proof-facts">For {r.text(i.work)}</p>}
      </div>
    </li>
  );
  return (
    <section className="proofs" aria-labelledby="finish-title" data-testid="finish">
      <h2 id="finish-title">Before you sign off</h2>
      <article className="check-row">
        <p className="check-line" role="status" data-testid="finish-line">
          {finishLine(review)}.
        </p>
        {open.length > 0 && <ul className="proof-points">{(all ? open : open.slice(0, FIRST)).map(row)}</ul>}
        {(open.length > FIRST || forChat.length > 0) && (
          <div className="proof-answer">
            {forChat.length > 0 && (
              <button
                type="button"
                className="secondary small"
                onClick={() => onHelp(finishWords(open))}
                data-testid="finish-help"
              >
                Ask a chat to work on these
              </button>
            )}
            {open.length > FIRST && (
              <button type="button" className="ghost small" onClick={() => setAll((v) => !v)} data-testid="finish-all">
                {all ? 'Show fewer' : `Show all ${open.length}`}
              </button>
            )}
          </div>
        )}
      </article>
      {/* A game's own checks come below: there it stays one line until I open it. */}
      <details className="check-row proofs-done" open={!game} data-testid="finish-person">
        <summary>What only a person can judge ({prompts.length})</summary>
        <p className="check-line">Nothing above answers these, and Nightport never ticks them for you.</p>
        <ul className="proof-points">
          {prompts.map((p) => (
            <li key={p.id} className="proof-point" data-testid={`finish-ask-${p.id}`}>
              <span className="check-mark">
                <Icon name="user" size={18} />
              </span>
              <div className="check-main">
                <div className="check-title">
                  <h3>{p.title}</h3>
                </div>
                <p className="check-line proof-facts">{r.text(p.ask)}</p>
              </div>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}

const ASKED: Record<GameRun['asked'], string> = {
  me: 'Started by you',
  chat: 'Asked for by a chat',
  auto: 'After a chat changed the game',
};

export function ChecksPane({
  project,
  onHelp,
  onError,
}: {
  project: Project;
  /** A new chat in this project with these words waiting in its box: I read them and send. */
  onHelp(words: string): void;
  onError(message: string): void;
}) {
  const r = useRedactor();
  const { status, show, again } = useGameStatus(project.id);
  const roblox = status?.info?.engine === 'roblox';
  const workspaces = useWorkspaces(project.id);
  // One that is only Roblox and has no game turned on has nothing to say here.
  const other = Boolean(status && !status.info && workspaces?.some((w) => w !== 'roblox'));
  const own = useOwnChecks(project.id, other);
  const { state: adopted, again: askAdopted } = useRobloxState(project.id, roblox);
  const [tests, setTests] = useState<string | null>(null);
  useEffect(() => setTests(null), [project.id]);
  const act = async (what: Promise<GameStatus | null>) => {
    try {
      const s = await what;
      if (s) show(s);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
      again();
    }
  };
  const run = (ids?: GameCheckId[]) =>
    void act(unwrap(api.games.run({ projectId: project.id, ...(ids ? { checks: ids } : {}) })));
  if (!status)
    return (
      <section className="ov-pane" data-testid="checks-pane">
        <p className="studio-note checks-body">Looking at the game...</p>
      </section>
    );
  const { info, running } = status;
  if (!info)
    return (
      <section className="ov-pane" data-testid="checks-pane">
        <header className={`ov-head${other ? ' checks-width' : ''}`}>
          <div>
            <h1>Checks</h1>
            <p className="ov-lead">
              {other
                ? 'What this project still has to show, from its own checks and its tasks.'
                : "There's no Unreal, Unity, Godot or Roblox game in this project's folder."}
            </p>
          </div>
        </header>
        {other && (
          <div className="checks-body">
            {own && (
              <FinishCard
                key={`finish-${project.id}`}
                projectId={project.id}
                game={null}
                own={own}
                workspaces={workspaces!}
                onHelp={onHelp}
              />
            )}
            <GameProofs projectId={project.id} onError={onError} />
            <WorkspaceChecks key={`own-${project.id}`} projectId={project.id} disabled={false} />
          </div>
        )}
      </section>
    );
  const words = checksWords(status);
  const last = running ?? status.runs.find((x) => !x.copy) ?? null;
  const newestOf = (id: GameCheckId) =>
    status.runs.find(
      (x) => !x.copy && x.checks.some((c) => c.id === id && (c.state === 'passed' || c.state === 'failed')),
    );
  const failedRun = status.latest.some((c) => c.state === 'failed')
    ? status.runs.find((x) => !x.copy && x.checks.some((c) => c.state === 'failed'))
    : undefined;
  const facts = [
    `${ENGINE_NAMES[info.engine]}${info.version ? ` ${info.version}` : ''}`,
    info.vr ? 'VR' : null,
    info.android ? 'Android' : null,
    info.folder ? r.name(info.folder) : null,
  ].filter(Boolean);
  const canRun = info.checks.some((c) => !c.blocked);
  // A Roblox game that is on and is still the one that was turned on: only then do its checks say anything.
  const ready = !roblox || canRun;
  const rows = (checks: readonly GameCheck[], part?: string) => (
    <ul className="checks-list">
      {checks.map((c) => (
        <CheckRow
          key={c.id}
          check={c}
          result={status.latest.find((x) => x.id === c.id) ?? null}
          live={last?.checks.find((x) => x.id === c.id) ?? null}
          changed={status.changed[c.id] ?? null}
          logOf={newestOf(c.id)?.id ?? null}
          busy={running !== null}
          {...(part === undefined ? {} : { part })}
          onRun={() => run([c.id])}
          onError={onError}
        />
      ))}
    </ul>
  );
  const files = roblox ? readsFiles(info.checks) : [];
  const lacking = files.filter((c) => c.blocked);
  const sendToChat = async () => {
    try {
      const found = await unwrap(api.games.words({ runId: failedRun!.id }));
      onHelp(
        `The checks of this game found problems. Find the cause of each, fix it, and run the checks again until they pass.\n\n${found}`,
      );
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <section className="ov-pane" data-testid="checks-pane" aria-label={`Checks of ${r.name(project.name)}`}>
      <header className="ov-head checks-width">
        <div>
          <h1>Checks</h1>
          <p className={`ov-lead checks-lead is-${words.tone}`} data-testid="checks-lead" role="status">
            {words.text}.
          </p>
          <p className="check-when">{facts.join(' · ')}</p>
        </div>
        <div className="checks-actions">
          {failedRun && !running && (
            <button
              type="button"
              className="secondary small"
              onClick={() => void sendToChat()}
              data-testid="checks-fix"
            >
              Ask a chat to fix it
            </button>
          )}
          {running ? (
            <button
              type="button"
              className="secondary small"
              onClick={() =>
                void unwrap(api.games.stop({ runId: running.id }))
                  .then(again)
                  .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)))
              }
              data-testid="checks-stop"
            >
              <Icon name="stop" size={14} />
              Stop the checks
            </button>
          ) : (
            ready && (
              <button
                type="button"
                className="small"
                disabled={!canRun}
                onClick={() => run()}
                data-testid="checks-run-all"
              >
                Run all checks
              </button>
            )
          )}
        </div>
      </header>
      <div className="checks-body">
        {roblox && adopted && (
          <AdoptionPanel
            project={project}
            state={adopted}
            onChanged={() => {
              askAdopted();
              again();
            }}
          />
        )}
        {roblox && adopted?.on && !adopted.refused && (
          <KnowledgePanel key={project.id} project={project} added={adopted.knowledge} onChanged={askAdopted} />
        )}
        {!roblox && !info.installed && (
          <div className="ov-card checks-missing" role="note">
            <div>
              <h2>Nightport can&rsquo;t find {ENGINE_NAMES[info.engine]}</h2>
              <p className="check-line">
                {info.checks[0]?.blocked} If it is somewhere else, show Nightport its program.
              </p>
            </div>
            <button
              type="button"
              className="secondary small"
              onClick={() => void act(unwrap(api.games.pickEngine({ projectId: project.id })))}
              data-testid="checks-pick-engine"
            >
              Choose the program
            </button>
          </div>
        )}
        {ready && workspaces && (
          <FinishCard
            key={`finish-${project.id}`}
            projectId={project.id}
            game={status}
            own={null}
            workspaces={workspaces}
            onHelp={onHelp}
          />
        )}
        <GameProofs projectId={project.id} onError={onError} />
        {!roblox && rows(info.checks)}
        {roblox && ready && (
          <>
            <section className="rbx-group" data-testid="checks-read">
              <h2>What the files say</h2>
              <p className="check-line">These only read the game&rsquo;s files. A pass doesn&rsquo;t mean it plays.</p>
              {rows(
                files.filter((c) => !c.blocked),
                '',
              )}
            </section>
            {lacking.length > 0 && (
              <section className="rbx-group" data-testid="checks-lacking">
                <h2>Needs something first</h2>
                <p className="check-line">These didn&rsquo;t run, so they say nothing about the game.</p>
                {rows(lacking, "Can't run yet")}
              </section>
            )}
            <section className="rbx-group" data-testid="checks-studio">
              <h2>What only playing it shows</h2>
              <p className="check-line">Play it in Roblox Studio yourself. None of the checks above stands for this.</p>
              {rows(
                info.checks.filter((c) => PLAYED.has(c.id)),
                'Not in Nightport',
              )}
            </section>
          </>
        )}

        {ready && (
          <section className="ov-card">
            <label className="checks-setting">
              <span>
                <span className="checks-setting-name">Check after every change</span>
                <span className="check-line">
                  When a chat changes this game, the quick checks run by themselves and any errors go back to that chat
                  to fix, up to 3 rounds. It takes your computer&rsquo;s power, and the fixing uses your plan.
                </span>
              </span>
              <input
                type="checkbox"
                className="switch"
                checked={status.auto}
                onChange={(e) => {
                  const on = e.target.checked;
                  // The switch moves at once; the answer reads the game's files first.
                  show({ ...status, auto: on });
                  void act(unwrap(api.games.setAuto({ projectId: project.id, on })));
                }}
                data-testid="checks-auto"
              />
            </label>
            {info.engine !== 'godot' && !roblox && (
              <form
                className="checks-tests"
                onSubmit={(e) => {
                  e.preventDefault();
                  void act(unwrap(api.games.setTests({ projectId: project.id, tests: (tests ?? '').trim() }))).then(
                    () => setTests(null),
                  );
                }}
              >
                <label htmlFor="checks-tests">
                  <span className="checks-setting-name">Only these tests</span>
                  <span className="check-line">
                    {info.engine === 'unreal'
                      ? "Part of the tests' names, with + between several. Empty runs all of the game's own."
                      : 'Part of a test name. Empty runs them all.'}
                  </span>
                </label>
                <span className="checks-tests-row">
                  <input
                    id="checks-tests"
                    type="text"
                    className="text-input"
                    value={tests ?? status.testFilter}
                    maxLength={200}
                    placeholder={info.engine === 'unreal' ? 'Combat.Damage+Inventory' : 'PlayerTests'}
                    onChange={(e) => setTests(e.target.value)}
                    data-testid="checks-tests"
                  />
                  <button
                    type="submit"
                    className="secondary small"
                    disabled={tests === null || tests.trim() === status.testFilter}
                  >
                    Save the filter
                  </button>
                </span>
              </form>
            )}
          </section>
        )}

        {status.runs.length > 0 && (
          <section className="ov-card" data-testid="checks-runs">
            <div className="ov-card-head">
              <h2>Earlier runs</h2>
            </div>
            <ul className="ov-rows">
              {status.runs.slice(0, 8).map((x) => {
                const s = runState(x);
                return (
                  <li key={x.id} className="ov-row">
                    <span className={`check-mark ${MARKS[s].tone}`}>
                      <Icon name={MARKS[s].icon} size={16} />
                    </span>
                    <span className="ov-row-main">
                      <span className="ov-row-title">
                        {MARKS[s].word}: {x.checks.map((c) => c.title).join(', ')}
                      </span>
                      <span className="ov-row-sub">
                        {ASKED[x.asked]}
                        {x.copy ? ', on its own copy' : ''} · {when(x.startedAt)}
                      </span>
                      {/* A copy's results stand nowhere else on this page. */}
                      {roblox &&
                        x.copy &&
                        x.checks
                          .filter((c) => c.state === 'blocked' || c.state === 'failed')
                          .map((c) => (
                            <span key={c.id} className="rbx-run-why">
                              {c.title}, {MARKS[c.state].word.toLowerCase()}: {r.text(c.summary)}
                            </span>
                          ))}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
    </section>
  );
}
