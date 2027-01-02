// Checks: what Nightport runs to see that the project still works, with what passed and when. An ordinary project's
// are its own commands (electron/workspaces), a game's go through its engine (electron/games).
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Project } from '../../../electron/shared/types';
import type { GameCheckId, GameStatus } from '../../../electron/shared/game';
import type { VerifyPlan, VerifyState, VerifyRun } from '../../../electron/shared/verification';
import { api, unwrap } from '../../api';
import { checksWords, tookWords } from '../../components/ChecksPane';
import { useRedactor } from '../../recording';
import { Button, Card, Dialog, Fold, LoadingState, Notice, Row, StateMark, Switch, type WorkState } from '../../ui';
import { ago, count, latestChecks, say } from './words';
import './dialogs.css';

type State = VerifyState | 'never';
const MARK: Record<State, [WorkState, string]> = {
  passed: ['finished', 'Passed'],
  failed: ['failed', 'Found problems'],
  running: ['working', 'Running'],
  waiting: ['waiting', 'Waits its turn'],
  blocked: ['waiting', "Can't run yet"],
  stopped: ['waiting', 'Stopped'],
  never: ['waiting', 'Not run yet'],
};

interface Line {
  id: string;
  title: string;
  state: State;
  /** What it found or what it is for, in a line without an end. */
  says: string | null;
  when: string;
  blocked: string | null;
  warnings: string[];
  details: string | null;
  problems: string[];
}

const ended = (s: State) => s !== 'never' && s !== 'running' && s !== 'waiting';
const whenWords = (ms: number | null, at: number | null, changed: number) =>
  [
    ms === null ? null : `Took ${tookWords(ms)}`,
    at === null ? null : ago(at),
    changed ? `${count(changed, 'file')} changed since` : null,
  ]
    .filter(Boolean)
    .join(', ');
const problemWords = (p: { file?: string | null; line?: number | null; text: string }) =>
  `${p.file ?? ''}${p.file && p.line ? `:${p.line}` : ''} ${p.text}`.trim();

function Lines({ lines, busy, hide, onRun }: { lines: Line[]; busy: boolean; hide: boolean; onRun(id: string): void }) {
  return (
    <Card testId="checks-lines">
      {lines.map((c) => (
        <div key={c.id} className="pd-check" data-testid={`check-line-${c.id}`} data-state={c.state}>
          <Row
            title={c.title}
            subtitle={
              c.blocked ??
              ([hide ? null : c.says, c.when, ended(c.state) ? null : c.warnings.join(', ')]
                .filter(Boolean)
                .join('. ') ||
                undefined)
            }
            trailing={
              <>
                <StateMark state={MARK[c.state][0]} label={MARK[c.state][1]} compact />
                <Button
                  size="sm"
                  kind="quiet"
                  disabled={busy || c.blocked !== null}
                  aria-label={`Run ${c.title}`}
                  onClick={() => onRun(c.id)}
                  testId={`check-go-${c.id}`}
                >
                  Run
                </Button>
              </>
            }
          />
          {!hide && (c.details || c.problems.length > 0) && (
            <Fold summary={c.problems.length ? 'What it found' : 'What it runs'} className="pd-check-more">
              {c.problems.length > 0 && (
                <ul className="pd-problems">
                  {c.problems.map((p, i) => (
                    <li key={i}>{p}</li>
                  ))}
                </ul>
              )}
              {c.details && <pre tabIndex={0}>{c.details}</pre>}
            </Fold>
          )}
        </div>
      ))}
    </Card>
  );
}

interface Props {
  project: Project;
  /** The game's checks; null: an ordinary project. */
  game: GameStatus | null;
  /** The whole page: what is still open, logs and earlier runs. */
  onPage(): void;
  /** A new chat here with these words in its box, not sent. */
  onHelp(words: string): void;
  onClose(): void;
}

export function ChecksDialog(props: Props) {
  return props.game?.info ? <GameChecks {...props} game={props.game} /> : <OwnChecks {...props} />;
}

function Foot({
  going,
  ready,
  onRun,
  onStop,
  onClose,
}: {
  going: boolean;
  ready: boolean;
  onRun(): void;
  onStop(): void;
  onClose(): void;
}) {
  return (
    <>
      <Button onClick={onClose}>Close</Button>
      {going ? (
        <Button icon="stop" onClick={onStop} testId="checks-dialog-stop">
          Stop
        </Button>
      ) : (
        <Button kind="main" disabled={!ready} onClick={onRun} testId="checks-dialog-run">
          Run all now
        </Button>
      )}
    </>
  );
}

function OwnChecks({ project, onPage, onHelp, onClose }: Props) {
  const r = useRedactor();
  const [plan, setPlan] = useState<VerifyPlan | null>(null);
  const [runs, setRuns] = useState<VerifyRun[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  /** The plan that waits for my yes: put away when another takes its place, or with this window. */
  const held = useRef<string | null>(null);
  const hold = useCallback((id: string | null) => {
    if (held.current && held.current !== id)
      void unwrap(api.verification.dismiss({ planId: held.current })).catch(() => undefined);
    held.current = id;
  }, []);
  const look = useCallback(async () => {
    const p = await unwrap(api.verification.preview({ projectId: project.id }));
    hold(p.id);
    setPlan(p);
    return p;
  }, [project.id, hold]);
  useEffect(() => {
    let alive = true;
    const read = () =>
      void unwrap(api.verification.runs({ projectId: project.id }))
        .then((l) => alive && setRuns(l))
        .catch(() => undefined);
    look().catch((e: unknown) => alive && setError(say(e)));
    read();
    const off = api.verification.onChanged((id) => id === project.id && read());
    return () => {
      alive = false;
      off();
      hold(null);
    };
  }, [project.id, look, hold]);

  const going = runs.find((x) => x.endedAt === null) ?? null;
  const latest = latestChecks(runs);
  const lines: Line[] = (plan?.checks ?? []).map((c) => {
    const last = going?.checks.find((x) => x.id === c.id) ?? latest.find((x) => x.id === c.id);
    const state: State = c.blocked ? 'blocked' : (last?.state ?? 'never');
    return {
      id: c.id,
      title: c.folder ? `${c.title} in ${r.path(c.folder)}` : c.title,
      state,
      says: last?.summary && !/^(passed|failed)\.?$/i.test(last.summary) ? last.summary.replace(/\.$/, '') : null,
      when: last && ended(state) ? whenWords(last.ms, last.startedAt, last.changed ?? 0) : '',
      blocked: c.blocked,
      warnings: c.warnings,
      details: [
        c.command,
        ...c.scripts.map((s) => `  ${s.name}: ${s.text}`),
        ...c.warnings,
        ...(last?.ending ? ['', last.ending] : []),
      ].join('\n'),
      problems: (last?.problems ?? []).map(problemWords),
    };
  });
  // "All" is what only looks. One that also writes files or goes online has its own button and says so beside it.
  const all = (plan?.checks ?? []).filter((c) => c.selected && !c.blocked).map((c) => c.id);
  const apart = lines.filter((l) => !l.blocked && !all.includes(l.id)).length;
  const run = async (ids: string[]) => {
    setStarting(true);
    setError(null);
    try {
      // A plan is good for one yes, and only for a while.
      const p = plan && held.current === plan.id && plan.expiresAt > Date.now() ? plan : await look();
      held.current = null;
      const made = await unwrap(api.verification.run({ planId: p.id, ids }));
      setRuns((old) => (old.some((x) => x.id === made.id) ? old : [made, ...old]));
    } catch (e) {
      setError(say(e));
    }
    await look().catch(() => undefined);
    setStarting(false);
  };
  const bad = lines.filter((l) => l.state === 'failed');
  return (
    <Dialog
      title={`Checks for ${r.name(project.name)}`}
      subtitle="What Nightport runs to see that the project still works. They are the project's own commands."
      onClose={onClose}
      testId="checks-dialog"
      footer={
        <Foot
          going={going !== null}
          ready={!starting && all.length > 0}
          onRun={() => void run(all)}
          onStop={() =>
            void unwrap(api.verification.stop({ runId: going!.id })).catch((e: unknown) => setError(say(e)))
          }
          onClose={onClose}
        />
      }
    >
      {error && <Notice tone="danger" message={r.text(error)} testId="checks-dialog-error" />}
      {!plan && !error && <LoadingState title="Looking for checks" />}
      {plan && !lines.length && (
        <div className="pd-stack">
          <p className="pd-note">
            This project has no checks Nightport knows. Most projects have a test or build command an AI can add.
          </p>
          <Button
            className="pd-start"
            onClick={() =>
              onHelp(
                'This project has no type check, tests or build command that runs by itself. Look at what it is, suggest the smallest set that would catch real mistakes, and ask me before you add anything.',
              )
            }
          >
            Ask an AI to suggest some
          </Button>
        </div>
      )}
      {lines.length > 0 && (
        <>
          <Lines lines={lines} busy={starting || going !== null} hide={r.on} onRun={(id) => void run([id])} />
          {bad.length > 0 && !going && (
            <Button
              className="pd-start"
              onClick={() =>
                onHelp(
                  `These checks found problems: ${bad.map((b) => b.title).join(', ')}. Run them, find the cause of each, fix it, and run them again until they pass.`,
                )
              }
              testId="checks-dialog-fix"
            >
              Ask an AI to fix it
            </Button>
          )}
          <p className="pd-note">
            {apart > 0 &&
              'Run all now starts the checks that only look. One that writes files or goes online has its own button. '}
            {plan && plan.more > 0 && `${plan.more} more are not listed. `}
            Only run them in a project you trust.
          </p>
        </>
      )}
      <Button kind="quiet" size="sm" className="pd-start" onClick={onPage} testId="checks-dialog-page">
        What is still open before you sign off
      </Button>
    </Dialog>
  );
}

function GameChecks({ project, game, onPage, onHelp, onClose }: Props & { game: GameStatus }) {
  const r = useRedactor();
  const [error, setError] = useState<string | null>(null);
  const act = (what: Promise<unknown>) => {
    setError(null);
    void what.catch((e: unknown) => setError(say(e)));
  };
  const info = game.info!;
  const going = game.running;
  const words = checksWords(game);
  const lines: Line[] = info.checks.map((c) => {
    const last = going?.checks.find((x) => x.id === c.id) ?? game.latest.find((x) => x.id === c.id);
    const state: State = c.blocked ? 'blocked' : (last?.state ?? 'never');
    return {
      id: c.id,
      title: c.title,
      state,
      says: (last && ended(state) ? last.summary : c.about).replace(/\.$/, ''),
      when: last && ended(state) ? whenWords(last.ms, last.startedAt, game.changed[c.id] ?? 0) : '',
      blocked: c.blocked,
      warnings: [],
      details: null,
      problems: (last?.problems ?? []).map(problemWords),
    };
  });
  const run = (ids?: GameCheckId[]) =>
    act(unwrap(api.games.run({ projectId: project.id, ...(ids ? { checks: ids } : {}) })));
  return (
    <Dialog
      title={`Checks for ${r.name(project.name)}`}
      subtitle={`${words.text}.`}
      onClose={onClose}
      testId="checks-dialog"
      footer={
        <Foot
          going={going !== null}
          ready={info.checks.some((c) => !c.blocked)}
          onRun={() => run()}
          onStop={() => act(unwrap(api.games.stop({ runId: going!.id })))}
          onClose={onClose}
        />
      }
    >
      {error && <Notice tone="danger" message={r.text(error)} testId="checks-dialog-error" />}
      {lines.length > 0 && (
        <Lines lines={lines} busy={going !== null} hide={r.on} onRun={(id) => run([id as GameCheckId])} />
      )}
      <Card>
        <Row
          title="Run after every change"
          subtitle="An AI sees what broke right away and tries to fix it, up to 3 times. That uses your plan"
          trailing={
            <Switch
              checked={game.auto}
              onChange={(on) => act(unwrap(api.games.setAuto({ projectId: project.id, on })))}
              label="Run after every change"
              testId="checks-dialog-auto"
            />
          }
        />
      </Card>
      {!going && game.latest.some((c) => c.state === 'failed') && (
        <Button
          className="pd-start"
          onClick={() =>
            onHelp(
              'The checks of this game found problems. Find the cause of each, fix it, and run the checks again until they pass.',
            )
          }
          testId="checks-dialog-fix"
        >
          Ask an AI to fix it
        </Button>
      )}
      <Button kind="quiet" size="sm" className="pd-start" onClick={onPage} testId="checks-dialog-page">
        Logs, earlier runs and everything else
      </Button>
    </Dialog>
  );
}
