// Compare models: one task, two to four attempts side by side, each an ordinary chat in a worktree of its
// own (electron/chat/compare.ts). I read what each one changed and keep one; the others can go.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CompareAttempt, ComparePick, CompareRun, CompareSummary } from '../../electron/shared/compare';
import { MAX_ATTEMPTS, suggested } from '../../electron/shared/compare';
import type { FileDiff, ModelOption, Project } from '../../electron/shared/types';
import { type Answerer, useAnswerers } from '../answerers';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { confirmDialog } from './ConfirmDialog';
import { DiffView } from './DiffView';
import { Icon, ModelDot } from './Icon';
import { LoadFailed } from './LoadFailed';
import { Select } from './Select';
import { useDraft } from './useDraft';
import './compare.css';

const LOOK_MS = 2500;

type Maker = ComparePick['provider'];
/** The AIs that can change files. Ollama and API profiles only read. */
const canBuild = (a: Answerer): a is Answerer & { provider: Maker } =>
  a.provider === 'claude' || a.provider === 'codex' || a.provider === 'gemini';

const STATE: Record<CompareAttempt['state'], { words: string; badge: string }> = {
  working: { words: 'Working', badge: 'working' },
  waiting: { words: 'Needs you', badge: 'working' },
  done: { words: 'Finished', badge: 'done' },
  failed: { words: 'Failed', badge: 'error' },
  gone: { words: 'Archived', badge: '' },
};

/** "45 seconds", "3 minutes". */
export function tookWords(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 90) return `${s} ${s === 1 ? 'second' : 'seconds'}`;
  const m = Math.round(s / 60);
  return `${m} minutes`;
}

/** Every file any attempt changed, in order. */
export const filesOf = (run: CompareRun): string[] =>
  [...new Set(run.attempts.flatMap((a) => a.files.map((f) => f.path)))].sort();

export function ComparePane(props: {
  id: string | null;
  projects: Project[];
  projectId: number | null;
  onShow(id: string | null): void;
  onOpenChat(projectId: number, chatId: number): void;
  onChatsChanged(projectId: number): void;
  onError(message: string): void;
}) {
  return props.id ? <Run {...props} id={props.id} /> : <Start {...props} />;
}

interface Row {
  key: number;
  who: string;
  model: string;
}
type Models = Partial<Record<Maker, ModelOption[]>>;

/** The models of the AIs in these rows, asked once each. */
function useModels(makers: string): Models {
  const [models, setModels] = useState<Models>({});
  const asked = useRef(new Set<string>());
  useEffect(() => {
    for (const p of makers.split(',') as Maker[]) {
      if (!p || asked.current.has(p)) continue;
      asked.current.add(p);
      void unwrap(api.providers.models({ provider: p }))
        .then((list) => setModels((m) => ({ ...m, [p]: list })))
        .catch(() => undefined);
    }
  }, [makers]);
  return models;
}

function toPick(a: Answerer & { provider: Maker }, model: string, models: Models): ComparePick {
  const named = models[a.provider]?.find((m) => m.value === model);
  return {
    provider: a.provider,
    ...(a.claudeAccount !== undefined ? { claudeAccount: a.claudeAccount } : {}),
    ...(a.codexAccount !== undefined ? { codexAccount: a.codexAccount } : {}),
    model: model || null,
    name: (named ? `${a.name}, ${named.displayName}` : a.name).slice(0, 80),
  };
}

/** Who makes one attempt, and on which of its models. */
function PickFields({
  n,
  row,
  answerers,
  models,
  onChange,
}: {
  n: number;
  row: Row;
  answerers: (Answerer & { provider: Maker })[];
  models: Models;
  onChange(to: Partial<Row>): void;
}) {
  const a = answerers.find((x) => x.key === row.who) ?? answerers[0];
  return (
    <>
      {a && <ModelDot provider={a.provider} />}
      <Select
        value={a?.key ?? ''}
        aria-label={`Who makes attempt ${n}`}
        onChange={(e) => onChange({ who: e.target.value, model: '' })}
        data-testid={`compare-who-${n - 1}`}
      >
        {answerers.map((x) => (
          <option key={x.key} value={x.key}>
            {x.name}
          </option>
        ))}
      </Select>
      <Select
        value={row.model}
        aria-label={`Model for attempt ${n}`}
        onChange={(e) => onChange({ model: e.target.value })}
        data-testid={`compare-model-${n - 1}`}
      >
        <option value="">Its usual model</option>
        {(a ? (models[a.provider] ?? []) : []).map((m) => (
          <option key={m.value} value={m.value}>
            {m.displayName}
          </option>
        ))}
      </Select>
    </>
  );
}

function Start({ projects, projectId, onShow, onChatsChanged, onError }: Parameters<typeof ComparePane>[0]) {
  const rec = useRedactor();
  const answerers = useAnswerers().filter(canBuild);
  const [task, setTask] = useDraft('nightport:draft:compare');
  const [project, setProject] = useState<number | null>(projectId ?? projects[0]?.id ?? null);
  const nextKey = useRef(2);
  const [rows, setRows] = useState<Row[]>(() =>
    ['claude', 'codex'].map((p, i) => ({
      key: i,
      who: answerers.find((a) => a.provider === p)?.key ?? answerers[0]?.key ?? 'claude',
      model: '',
    })),
  );
  const [earlier, setEarlier] = useState<CompareSummary[]>([]);
  const [uncommitted, setUncommitted] = useState(0);
  const [starting, setStarting] = useState(false);
  const who = (r: Row) => answerers.find((a) => a.key === r.who) ?? answerers[0];

  useEffect(() => {
    void unwrap(api.compare.list())
      .then(setEarlier)
      .catch(() => undefined);
  }, []);

  const models = useModels([...new Set(rows.map((r) => who(r)?.provider))].join());
  const [tests, setTests] = useState(true);

  useEffect(() => {
    setUncommitted(0);
    if (project === null) return;
    let here = true;
    void unwrap(api.git.projectDiffStat({ projectId: project }))
      .then((d) => here && setUncommitted(d?.files ?? 0))
      .catch(() => undefined);
    return () => {
      here = false;
    };
  }, [project]);

  const change = (key: number, to: Partial<Row>) =>
    setRows((all) => all.map((r) => (r.key === key ? { ...r, ...to } : r)));

  const start = async () => {
    if (project === null || !task.trim() || starting) return;
    setStarting(true);
    try {
      const picks = rows.flatMap((r): ComparePick[] => {
        const a = who(r);
        return a ? [toPick(a, r.model, models)] : [];
      });
      const run = await unwrap(
        api.compare.start({ id: crypto.randomUUID(), projectId: project, task: task.trim(), picks, tests }),
      );
      setTask('');
      onChatsChanged(project);
      onShow(run.id);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
      setStarting(false);
    }
  };

  return (
    <section className="settings compare" data-testid="compare-start">
      <form
        className="page"
        onSubmit={(e) => {
          e.preventDefault();
          void start();
        }}
      >
        <h1>Compare models</h1>
        <p className="page-intro">
          Give one task to several models. Each works on its own copy of the project, so you can read what they changed
          side by side and keep the best.
        </p>
        <label className="cmp-field">
          <span>Task</span>
          <textarea
            className="text-input"
            rows={5}
            value={task}
            placeholder="What should they build or fix?"
            onChange={(e) => setTask(e.target.value)}
            data-testid="compare-task"
          />
        </label>
        <label className="cmp-field">
          <span>Project</span>
          <Select
            value={String(project ?? '')}
            onChange={(e) => setProject(Number(e.target.value))}
            data-testid="compare-project"
          >
            {projects.map((p) => (
              <option key={p.id} value={String(p.id)}>
                {rec.name(p.name)}
              </option>
            ))}
          </Select>
        </label>
        {uncommitted > 0 && (
          <p className="cmp-note">
            They start from the last commit. {uncommitted} changed {uncommitted === 1 ? 'file' : 'files'} in this
            project {uncommitted === 1 ? "isn't" : "aren't"} committed yet, so they won't see{' '}
            {uncommitted === 1 ? 'it' : 'them'}.
          </p>
        )}
        <fieldset className="cmp-picks">
          <legend>Models</legend>
          {rows.map((r, i) => {
            return (
              <div key={r.key} className="cmp-pick">
                <PickFields
                  n={i + 1}
                  row={r}
                  answerers={answerers}
                  models={models}
                  onChange={(to) => change(r.key, to)}
                />
                <button
                  type="button"
                  className="ghost icon-only"
                  aria-label={`Remove attempt ${i + 1}`}
                  title={rows.length <= 2 ? 'A comparison needs two' : `Remove attempt ${i + 1}`}
                  disabled={rows.length <= 2}
                  onClick={() => setRows((all) => all.filter((x) => x.key !== r.key))}
                >
                  <Icon name="x" size={14} />
                </button>
              </div>
            );
          })}
          {rows.length < MAX_ATTEMPTS && (
            <button
              type="button"
              className="ghost small cmp-add"
              onClick={() =>
                setRows((all) => [...all, { key: nextKey.current++, who: answerers[0]?.key ?? '', model: '' }])
              }
              data-testid="compare-add"
            >
              <Icon name="plus" size={14} />
              Add another
            </button>
          )}
        </fieldset>
        <label className="cmp-tests">
          <span>
            <strong>Ask each one to run the tests</strong>
            <small>When it is done. Nightport then shows whose tests passed, and which one to look at first.</small>
          </span>
          <input
            type="checkbox"
            role="switch"
            className="switch"
            checked={tests}
            onChange={(e) => setTests(e.target.checked)}
            data-testid="compare-tests"
          />
        </label>
        <div className="cmp-go">
          <button
            type="submit"
            disabled={!task.trim() || project === null || starting}
            title={project === null ? 'Pick a project first' : !task.trim() ? 'Write the task first' : undefined}
            data-testid="compare-go"
          >
            {starting ? 'Making the copies' : `Start ${rows.length} attempts`}
          </button>
          <span className="cmp-note">Each one uses its own plan.</span>
        </div>

        {earlier.length > 0 && (
          <>
            <h2>Earlier comparisons</h2>
            <ul className="cmp-earlier" data-testid="compare-earlier">
              {earlier.map((r) => (
                <li key={r.id}>
                  <button type="button" className="row-main" onClick={() => onShow(r.id)}>
                    <span className="cmp-earlier-task">{rec.text(r.task)}</span>
                    <span className="cmp-note">
                      {r.names.join(', ')}. {new Date(r.createdAt).toLocaleDateString()}
                      {r.kept !== null && ', one kept'}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="ghost small"
                    title="Take it off this list. Its chats stay."
                    onClick={() =>
                      void unwrap(api.compare.forget({ id: r.id }))
                        .then(() => setEarlier((all) => all.filter((x) => x.id !== r.id)))
                        .catch((e: unknown) => onError(String(e)))
                    }
                  >
                    Remove from list
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </form>
    </section>
  );
}

function Run({ id, onShow, onOpenChat, onChatsChanged, onError }: Parameters<typeof ComparePane>[0] & { id: string }) {
  const rec = useRedactor();
  const [run, setRun] = useState<CompareRun | null>(null);
  const [failed, setFailed] = useState(false);
  const [file, setFile] = useState<string | null>(null);
  const [acting, setActing] = useState(false);
  const [adding, setAdding] = useState(false);
  const here = useRef(true);

  const load = useCallback(async () => {
    try {
      const r = await unwrap(api.compare.get({ id }));
      if (!here.current) return;
      setRun(r);
      setFailed(false);
    } catch {
      if (here.current) setFailed(true);
    }
  }, [id]);

  const going = !run || run.attempts.some((a) => a.state === 'working' || a.state === 'waiting');
  // One look at a time, with a rest between two: each asks git about every copy.
  useEffect(() => {
    here.current = true;
    let timer = 0;
    let on = true;
    const look = async () => {
      if (!document.hidden) await load();
      if (on && going) timer = window.setTimeout(() => void look(), LOOK_MS);
    };
    void look();
    return () => {
      on = false;
      here.current = false;
      window.clearTimeout(timer);
    };
  }, [load, going]);

  const files = useMemo(() => (run ? filesOf(run) : []), [run]);
  const shown = file && files.includes(file) ? file : (files[0] ?? null);

  if (!run)
    return (
      <section className="settings compare">
        {failed && <LoadFailed what="the comparison" onRetry={() => void load()} />}
      </section>
    );

  /** Whether it worked. */
  const act = async (fn: () => Promise<unknown>): Promise<boolean> => {
    setActing(true);
    try {
      await fn();
      onChatsChanged(run.projectId);
      return true;
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      await load();
      if (here.current) setActing(false);
    }
  };

  const keep = async (a: CompareAttempt) => {
    const ok = await confirmDialog({
      title: `Keep what ${a.name} made?`,
      body: `Its changes are committed and merged into ${run.base} on this PC. Nothing is pushed. The other attempts stay until you archive them.`,
      lists: [{ label: 'Files', items: a.files.map((f) => f.path) }],
      confirm: `Merge into ${run.base}`,
    });
    if (ok) await act(() => unwrap(api.compare.keep({ id, chatId: a.chatId })));
  };

  const pick = run.kept === null ? suggested(run.attempts) : null;
  const rest = run.kept === null ? [] : run.attempts.filter((a) => a.chatId !== run.kept && a.state !== 'gone');
  const archiveRest = async () => {
    const ok = await confirmDialog({
      title: `Archive the other ${rest.length === 1 ? 'attempt' : `${rest.length} attempts`}?`,
      body: 'Their chats can be brought back from Archived chats. Their changes are deleted with their copies of the project.',
      lists: [{ label: 'Attempts', items: rest.map((a) => a.name) }],
      confirm: 'Archive and delete changes',
      danger: true,
    });
    if (ok) await act(() => unwrap(api.compare.archiveRest({ id })));
  };

  return (
    <section className="settings compare" data-testid="compare-run">
      <div className="cmp-page">
        <button type="button" className="ghost small cmp-back" onClick={() => onShow(null)}>
          <Icon name="chevronLeft" size={14} />
          New comparison
        </button>
        <div className="cmp-head">
          <h1 className="cmp-task">{rec.text(run.task)}</h1>
          {run.kept === null && run.attempts.length < MAX_ATTEMPTS && !adding && (
            <button type="button" className="secondary" onClick={() => setAdding(true)} data-testid="compare-more">
              <Icon name="plus" size={14} />
              Add another attempt
            </button>
          )}
        </div>
        {adding && (
          <AddAttempt
            n={run.attempts.length + 1}
            base={run.base}
            busy={acting}
            onAdd={(p) =>
              void act(() => unwrap(api.compare.add({ id, pick: p, dispatchId: crypto.randomUUID() }))).then(
                (ok) => ok && setAdding(false),
              )
            }
            onCancel={() => setAdding(false)}
          />
        )}
        {rest.length > 0 && (
          <div className="cmp-after">
            <span>
              {run.attempts.find((a) => a.chatId === run.kept)?.name} is merged into {run.base}.
            </span>
            <button
              type="button"
              className="secondary"
              disabled={acting}
              onClick={() => void archiveRest()}
              data-testid="compare-archive-rest"
            >
              Archive the {rest.length === 1 ? 'other' : 'others'}
            </button>
          </div>
        )}

        {pick && (
          <p className="cmp-verdict" data-testid="compare-verdict">
            {pick.why}
            {pick.chatId !== null && ' Read its changes before you keep it.'}
          </p>
        )}

        <div className="cmp-scroll">
          <div className="cmp-grid" style={{ '--n': run.attempts.length } as React.CSSProperties}>
            {run.attempts.map((a) => (
              <Attempt
                key={a.chatId}
                a={a}
                kept={run.kept === a.chatId}
                suggested={pick?.chatId === a.chatId}
                canKeep={run.kept === null}
                acting={acting}
                onOpen={() => onOpenChat(run.projectId, a.chatId)}
                onKeep={() => void keep(a)}
              />
            ))}
          </div>

          {files.length > 0 && (
            <>
              <div className="cmp-file">
                <label htmlFor="cmp-file">Compare file</label>
                <Select
                  id="cmp-file"
                  value={shown ?? ''}
                  onChange={(e) => setFile(e.target.value)}
                  data-testid="compare-file"
                >
                  {files.map((f) => {
                    const n = run.attempts.filter((a) => a.files.some((x) => x.path === f)).length;
                    return (
                      <option key={f} value={f}>
                        {f} ({n} of {run.attempts.length})
                      </option>
                    );
                  })}
                </Select>
              </div>
              {shown && (
                <div
                  className="cmp-grid"
                  style={{ '--n': run.attempts.length } as React.CSSProperties}
                  data-testid="compare-diffs"
                >
                  {run.attempts.map((a) => (
                    <Change key={a.chatId} id={id} a={a} path={shown} onError={onError} />
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}

function AddAttempt({
  n,
  base,
  busy,
  onAdd,
  onCancel,
}: {
  n: number;
  base: string;
  busy: boolean;
  onAdd(pick: ComparePick): void;
  onCancel(): void;
}) {
  const answerers = useAnswerers().filter(canBuild);
  const [row, setRow] = useState<Row>({ key: 0, who: answerers[0]?.key ?? '', model: '' });
  const a = answerers.find((x) => x.key === row.who) ?? answerers[0];
  const models = useModels(a?.provider ?? '');
  return (
    <div className="cmp-adding" data-testid="compare-adding">
      <div className="cmp-pick">
        <PickFields
          n={n}
          row={row}
          answerers={answerers}
          models={models}
          onChange={(to) => setRow((r) => ({ ...r, ...to }))}
        />
      </div>
      <div className="row-actions">
        <button
          type="button"
          disabled={!a || busy}
          onClick={() => a && onAdd(toPick(a, row.model, models))}
          data-testid="compare-more-go"
        >
          {busy ? 'Making its copy' : 'Start it'}
        </button>
        <button type="button" className="ghost" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
      <p className="cmp-note">It gets the same task and starts from the last commit on {base}.</p>
    </div>
  );
}

function Attempt({
  a,
  kept,
  suggested: first,
  canKeep,
  acting,
  onOpen,
  onKeep,
}: {
  a: CompareAttempt;
  kept: boolean;
  /** The one to look at first. */
  suggested: boolean;
  canKeep: boolean;
  acting: boolean;
  onOpen(): void;
  onKeep(): void;
}) {
  const rec = useRedactor();
  const state = STATE[a.state];
  const added = a.files.reduce((n, f) => n + (f.added ?? 0), 0);
  const removed = a.files.reduce((n, f) => n + (f.removed ?? 0), 0);
  const free = a.state === 'done' || a.state === 'failed';
  return (
    <article className="cmp-attempt" data-testid={`attempt-${a.chatId}`} aria-label={a.name}>
      <header>
        <ModelDot provider={a.provider} />
        <h2>{a.name}</h2>
        {first && <span className="badge cmp-first">Suggested</span>}
        <span className={`badge ${kept ? 'done' : state.badge}`}>{kept ? 'Kept' : state.words}</span>
      </header>
      <p className="cmp-note">
        {a.files.length === 0 ? (
          a.state === 'done' ? (
            'Changed nothing'
          ) : a.state === 'gone' ? (
            'Its changes went with its copy of the project.'
          ) : (
            'No changes yet'
          )
        ) : (
          <>
            {a.files.length} {a.files.length === 1 ? 'file' : 'files'}, <span className="plus">+{added}</span>{' '}
            <span className="minus">-{removed}</span>
          </>
        )}
        {a.ms !== null && a.state === 'done' && `, in ${tookWords(a.ms)}`}
      </p>
      {a.files.length > 0 && a.state === 'done' && (
        <p className={`cmp-ran ${a.tests ? (a.tests.passed ? 'is-ok' : 'is-bad') : ''}`} title={a.tests?.command}>
          <Icon name={a.tests ? (a.tests.passed ? 'check' : 'x') : 'info'} size={14} />
          {a.tests
            ? `Its tests ${a.tests.passed ? 'passed' : 'failed'}${a.tests.changedSince ? ', but it changed files after that' : ''}`
            : "Didn't run any tests"}
        </p>
      )}
      {a.reason && <p className="cmp-reason">{a.reason}</p>}
      {a.reply && a.state !== 'working' && <p className="cmp-reply">{rec.text(a.reply)}</p>}
      {a.state !== 'gone' && (
        <div className="row-actions">
          {canKeep && (
            <button
              type="button"
              className={first ? undefined : 'secondary'}
              disabled={!free || !a.files.length || acting}
              title={!free ? 'Wait until it has finished' : !a.files.length ? 'It changed nothing' : undefined}
              onClick={onKeep}
              data-testid={`compare-keep-${a.chatId}`}
            >
              Keep this one
            </button>
          )}
          <button type="button" className="secondary" onClick={onOpen}>
            Open chat
          </button>
        </div>
      )}
    </article>
  );
}

function Change({ id, a, path, onError }: { id: string; a: CompareAttempt; path: string; onError(m: string): void }) {
  const [diff, setDiff] = useState<FileDiff | null>(null);
  const f = a.files.find((x) => x.path === path);
  // Read again when its line counts move, and not at every look.
  const mark = f ? `${f.added}:${f.removed}:${a.state}` : null;
  useEffect(() => {
    if (mark === null) return setDiff(null);
    let here = true;
    void unwrap(api.compare.diff({ id, chatId: a.chatId, path }))
      .then((d) => here && setDiff(d))
      .catch((e: unknown) => here && onError(e instanceof Error ? e.message : String(e)));
    return () => {
      here = false;
    };
  }, [id, a.chatId, path, mark, onError]);
  return (
    <div className="cmp-change">
      <span className="cmp-note">{a.name}</span>
      {mark === null ? (
        <p className="cmp-none">Didn't change this file</p>
      ) : (
        diff?.path === path && <DiffView diff={diff} />
      )}
    </div>
  );
}
