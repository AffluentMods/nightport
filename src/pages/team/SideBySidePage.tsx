// "Try it side by side": one job, two to four versions, each made by an ordinary chat in its own copy of the project
// (electron/chat/compare.ts). I see what each did, what its tests said, and keep one; the others can go.
import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  MAX_ATTEMPTS,
  suggested,
  type CompareAttempt,
  type ComparePick,
  type CompareRun,
  type CompareSummary,
} from '../../../electron/shared/compare';
import type { FileDiff, ModelOption, Project } from '../../../electron/shared/types';
import { isReady, useReadiness, withReadiness } from '../../aiReady';
import { isVersion, useAnswerers, type Answerer } from '../../answerers';
import { api, unwrap } from '../../api';
import { DiffView } from '../../components/DiffView';
import { useDraft } from '../../components/useDraft';
import { useRedactor } from '../../recording';
import {
  Button,
  Card,
  FailedState,
  Field,
  LoadingState,
  Menu,
  Notice,
  Page,
  Row,
  Select,
  StateMark,
  Switch,
  Tag,
  TextArea,
  confirmDialog,
  type WorkState,
} from '../../ui';
import { Face } from './Face';
import { shownAi } from './names';
import { ProjectChip } from './ProjectChip';
import './side.css';
import { filesOf, notKeptWords, oneLine, sideSub, testWords, tookWords } from './side-words';
import { clip, listed, plainLine } from './talk-words';
import './team.css';
import './work.css';

const LOOK_MS = 2500;
const UNCOMMITTED_MS = 4000;
const say = (e: unknown) => (e instanceof Error ? e.message : String(e));

type Maker = ComparePick['provider'];
type Builder = Answerer & { provider: Maker };
/** The AIs that can change files. A model on this PC and one on a key only read, and a version of mine isn't taken yet. */
const canBuild = (a: Answerer): a is Builder =>
  !isVersion(a) && (a.provider === 'claude' || a.provider === 'codex' || a.provider === 'gemini');
const useBuilders = (): Builder[] => {
  const all = useAnswerers();
  return useMemo(() => all.filter(canBuild), [all]);
};

export interface SideBySidePageProps {
  /** A run that is there, or null for the form. */
  id: string | null;
  projects: readonly Project[];
  projectId: number | null;
  onShow(id: string | null): void;
  onOpenChat(projectId: number, chatId: number): void;
  onChatsChanged(projectId: number): void;
  onBack?(): void;
}

export function SideBySidePage(props: SideBySidePageProps) {
  return props.id ? <Run {...props} id={props.id} /> : <Start {...props} />;
}

interface Pick {
  key: number;
  /** An answerer's key; '' follows who can answer. */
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

function toPick(a: Builder, model: string, models: Models): ComparePick {
  const named = models[a.provider]?.find((m) => m.value === model);
  return {
    provider: a.provider,
    ...(a.claudeAccount !== undefined ? { claudeAccount: a.claudeAccount } : {}),
    ...(a.codexAccount !== undefined ? { codexAccount: a.codexAccount } : {}),
    model: model || null,
    name: (named ? `${a.name}, ${named.displayName}` : a.name).slice(0, 80),
  };
}

/** Who makes one version, and on which of its models. */
function PickFields({
  n,
  who,
  model,
  builders,
  models,
  onChange,
}: {
  n: number;
  who: Builder | undefined;
  model: string;
  builders: readonly Builder[];
  models: Models;
  onChange(to: Partial<Pick>): void;
}) {
  const readiness = useReadiness();
  return (
    <>
      <Face who={{ provider: who?.provider ?? 'claude', claudeAccount: who?.claudeAccount ?? null }} />
      <Select
        value={who?.key ?? ''}
        aria-label={`Who makes version ${n}`}
        onChange={(e) => onChange({ who: e.target.value, model: '' })}
        data-testid={`compare-who-${n - 1}`}
      >
        {builders.map((x) => (
          <option key={x.key} value={x.key}>
            {withReadiness(x.name, isReady(readiness, x))}
          </option>
        ))}
      </Select>
      <Select
        value={model}
        aria-label={`Model for version ${n}`}
        onChange={(e) => onChange({ model: e.target.value })}
        data-testid={`compare-model-${n - 1}`}
      >
        <option value="">Its usual model</option>
        {(who ? (models[who.provider] ?? []) : []).map((m) => (
          <option key={m.value} value={m.value}>
            {m.displayName}
          </option>
        ))}
      </Select>
    </>
  );
}

/** How many files of the project aren't committed; 0 while that isn't known. */
function useUncommitted(projectId: number | null, again: unknown): number {
  const [files, setFiles] = useState(0);
  useEffect(() => {
    setFiles(0);
    if (projectId === null) return;
    let here = true;
    // Looked at again now and then: I can save or commit something while this page is open.
    const look = () => {
      if (!document.hidden)
        void unwrap(api.git.projectDiffStat({ projectId }))
          .then((d) => here && setFiles(d?.files ?? 0))
          .catch(() => undefined);
    };
    look();
    const timer = window.setInterval(look, UNCOMMITTED_MS);
    return () => {
      here = false;
      window.clearInterval(timer);
    };
  }, [projectId, again]);
  return files;
}

function Start({ projects, projectId, onShow, onChatsChanged, onBack }: SideBySidePageProps) {
  const base = useId();
  const rec = useRedactor();
  const builders = useBuilders();
  const readiness = useReadiness();
  const [task, setTask] = useDraft('nightport:draft:compare');
  const [project, setProject] = useState<number | null>(
    projectId ?? projects.find((p) => !p.general)?.id ?? projects[0]?.id ?? null,
  );
  const nextKey = useRef(2);
  const [rows, setRows] = useState<Pick[]>([
    { key: 0, who: '', model: '' },
    { key: 1, who: '', model: '' },
  ]);
  const [earlier, setEarlier] = useState<CompareSummary[]>([]);
  const [tests, setTests] = useState(true);
  const [starting, setStarting] = useState(false);
  const making = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const uncommitted = useUncommitted(project, null);

  useEffect(() => {
    void unwrap(api.compare.list())
      .then(setEarlier)
      .catch(() => undefined);
  }, []);

  // A row I didn't touch follows who can answer: another AI each, and the same one again when there is only one.
  const ready = builders.filter((b) => isReady(readiness, b) !== false);
  const pool = ready.length ? ready : builders;
  const one = pool.filter((b, i) => pool.findIndex((x) => x.provider === b.provider) === i);
  const whoOf = (r: Pick, i: number) => builders.find((b) => b.key === r.who) ?? one[i % Math.max(1, one.length)];
  const who = rows.map(whoOf);
  const models = useModels([...new Set(who.map((b) => b?.provider ?? ''))].join());
  const out = who.filter((b): b is Builder => Boolean(b) && isReady(readiness, b!) === false);

  const change = (key: number, to: Partial<Pick>) =>
    setRows((all) => all.map((r) => (r.key === key ? { ...r, ...to } : r)));
  const why =
    project === null
      ? 'Pick a project first.'
      : out.length
        ? `${listed([...new Set(out.map((b) => b.name))])} can't answer yet. Connect it in Settings, Your AIs, or pick another.`
        : null;

  const start = async () => {
    if (project === null || !task.trim() || why || making.current) return;
    making.current = true;
    setStarting(true);
    setError(null);
    try {
      const picks = rows.flatMap((r, i): ComparePick[] => (who[i] ? [toPick(who[i], r.model, models)] : []));
      const run = await unwrap(
        api.compare.start({ id: crypto.randomUUID(), projectId: project, task: task.trim(), picks, tests }),
      );
      setTask('');
      onChatsChanged(project);
      onShow(run.id);
    } catch (e) {
      setError(say(e));
      making.current = false;
      setStarting(false);
    }
  };

  return (
    <Page
      title="Try it side by side"
      subtitle="Each AI makes its own version of the same job. You look at them and keep the best."
      testId="compare-start"
      {...(onBack ? { back: { label: 'Team up', onClick: onBack } } : {})}
    >
      <Field label="What is the job?" htmlFor={`${base}t`}>
        <TextArea
          id={`${base}t`}
          value={task}
          autoFocus
          placeholder="For example: make the forecast page easier to read"
          onChange={(e) => setTask(e.target.value)}
          testId="compare-task"
        />
      </Field>
      <section aria-labelledby={`${base}w`}>
        <h2 className="tu-h" id={`${base}w`}>
          Who makes a version?
        </h2>
        <Card>
          {rows.map((r, i) => (
            <div key={r.key} className="seat-row side-pick">
              <PickFields
                n={i + 1}
                who={who[i]}
                model={r.model}
                builders={builders}
                models={models}
                onChange={(to) => change(r.key, to.who ? to : { ...to, who: r.who || (who[i]?.key ?? '') })}
              />
              <Button
                kind="quiet"
                size="sm"
                icon="x"
                aria-label={`Remove version ${i + 1}`}
                title={rows.length <= 2 ? 'It takes two' : undefined}
                disabled={rows.length <= 2}
                onClick={() => setRows((all) => all.filter((x) => x.key !== r.key))}
              />
            </div>
          ))}
          {rows.length < MAX_ATTEMPTS && (
            <div className="seat-row">
              <Row
                icon="plus"
                title="Add one more"
                onClick={() => setRows((all) => [...all, { key: nextKey.current++, who: '', model: '' }])}
                testId="compare-add"
              />
            </div>
          )}
          <div className="seat-row">
            <Row
              title="Ask each one to run the tests"
              subtitle="When it is done. You then see whose tests passed, and which one to look at first"
              trailing={
                <Switch
                  label="Ask each one to run the tests"
                  checked={tests}
                  onChange={setTests}
                  testId="compare-tests"
                />
              }
            />
          </div>
        </Card>
      </section>
      {uncommitted > 0 && (
        <p className="tu-hint" data-testid="compare-uncommitted">
          They start from your last commit. {uncommitted} changed {uncommitted === 1 ? "file isn't" : "files aren't"} in
          it yet, so they won't see {uncommitted === 1 ? 'that one' : 'those'}.
        </p>
      )}
      {error && <Notice tone="danger" message={error} onDismiss={() => setError(null)} testId="compare-error" />}
      <div className="tu-go">
        <ProjectChip projects={projects} value={project} onChange={(id) => setProject(id)} testId="compare-project" />
        <span className="tu-go-why" role="status">
          {starting ? 'Making a copy of the project for each' : (why ?? 'Each one uses its own plan.')}
        </span>
        <Button
          kind="main"
          size="lg"
          disabled={!task.trim() || Boolean(why) || starting}
          title={!task.trim() ? 'Write the job first' : undefined}
          onClick={() => void start()}
          testId="compare-go"
        >
          {starting ? 'Starting' : `Start ${rows.length} versions`}
        </Button>
      </div>

      {earlier.length > 0 && (
        <section aria-labelledby={`${base}e`}>
          <h2 className="tu-h" id={`${base}e`}>
            Earlier ones
          </h2>
          <Card testId="compare-earlier">
            {earlier.map((r) => {
              const title = rec.text(clip(plainLine(r.task.split(/\r?\n/).find((l) => l.trim()) ?? ''), 90));
              return (
                <Row
                  key={r.id}
                  title={title}
                  subtitle={`${listed(r.names.map((n) => shownAi(rec, n)))}. ${new Date(r.createdAt).toLocaleDateString()}${r.kept !== null ? ', one kept' : ''}`}
                  trailing={
                    <span className="tu-buttons">
                      <Button
                        size="sm"
                        aria-label={`Open: ${title}`}
                        onClick={() => onShow(r.id)}
                        testId={`compare-open-${r.id}`}
                      >
                        Open
                      </Button>
                      <Menu
                        label={`More for ${title}`}
                        items={[
                          {
                            id: 'forget',
                            label: 'Take it off this list',
                            detail: 'Its chats stay',
                            icon: 'x',
                            testId: 'compare-forget',
                            run: () =>
                              void unwrap(api.compare.forget({ id: r.id }))
                                .then(() => setEarlier((all) => all.filter((x) => x.id !== r.id)))
                                .catch((e: unknown) => setError(say(e))),
                          },
                        ]}
                      />
                    </span>
                  }
                />
              );
            })}
          </Card>
        </section>
      )}
    </Page>
  );
}

function Run({ id, onShow, onOpenChat, onChatsChanged, onBack }: SideBySidePageProps & { id: string }) {
  const base = useId();
  const rec = useRedactor();
  const [run, setRun] = useState<CompareRun | null>(null);
  const [failed, setFailed] = useState(false);
  /** Whose changes I asked to see: null shows none. */
  const [file, setFile] = useState<string | null>(null);
  const [acting, setActing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const here = useRef(true);
  const changes = useRef<HTMLElement>(null);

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
    // The first look also when another window covers this one: it is there when I come back to it.
    let first = true;
    const look = async () => {
      if (first || !document.hidden) await load();
      first = false;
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
  const uncommitted = useUncommitted(run && run.kept === null && !going ? run.projectId : null, error);
  const back = onBack ? { back: { label: 'Team up', onClick: onBack } } : {};
  if (!run)
    return (
      <Page wide title="Try it side by side" {...back}>
        {failed ? (
          <FailedState title="This one couldn't be read" body="Try again in a moment." onRetry={() => void load()} />
        ) : (
          <LoadingState />
        )}
      </Page>
    );

  /** Whether it worked. */
  const act = async (fn: () => Promise<unknown>): Promise<boolean> => {
    setActing(true);
    setError(null);
    try {
      await fn();
      onChatsChanged(run.projectId);
      return true;
    } catch (e) {
      setError(notKeptWords(say(e)));
      return false;
    } finally {
      await load();
      if (here.current) setActing(false);
    }
  };
  const nameOf = (a: CompareAttempt) => shownAi(rec, a.name);
  const keep = async (a: CompareAttempt) => {
    const ok = await confirmDialog({
      title: `Keep what ${nameOf(a)} made?`,
      body: `Its changes go into your project, on ${rec.name(run.base)}, on this computer. Nothing is sent anywhere. The other versions stay until you put them away.`,
      lists: [{ label: 'Files', items: a.files.map((f) => rec.path(f.path)) }],
      confirm: 'Keep this one',
    });
    if (ok) await act(() => unwrap(api.compare.keep({ id, chatId: a.chatId })));
  };
  const first = run.kept === null ? suggested(run.attempts) : null;
  const kept = run.attempts.find((a) => a.chatId === run.kept);
  const rest = kept ? run.attempts.filter((a) => a !== kept && a.state !== 'gone') : [];
  const archiveRest = async () => {
    const ok = await confirmDialog({
      title: `Put away the other ${rest.length === 1 ? 'version' : `${rest.length} versions`}?`,
      body: 'Their chats can be brought back from Archived chats. What they changed is deleted with their copies of the project.',
      lists: [{ label: 'Versions', items: rest.map(nameOf) }],
      confirm: 'Put away and delete their changes',
      danger: true,
    });
    if (ok) await act(() => unwrap(api.compare.archiveRest({ id })));
  };
  const shown = file !== null ? (files.includes(file) ? file : (files[0] ?? null)) : null;
  const see = (a: CompareAttempt) => {
    setFile(a.files[0]?.path ?? null);
    setTimeout(() => {
      changes.current?.scrollIntoView({ block: 'nearest' });
      changes.current?.focus({ preventScroll: true });
    });
  };

  return (
    <Page
      wide
      title="Try it side by side"
      subtitle={kept ? `Same job, ${run.attempts.length} versions. You kept one.` : sideSub(run.attempts.length)}
      testId="compare-run"
      actions={
        run.kept !== null ? (
          <Button onClick={() => onShow(null)} testId="compare-new">
            Try another job
          </Button>
        ) : (
          run.attempts.length < MAX_ATTEMPTS &&
          !adding && (
            <Button icon="plus" onClick={() => setAdding(true)} testId="compare-more">
              Add one more
            </Button>
          )
        )
      }
      {...back}
    >
      <p className="side-job" data-testid="compare-job">
        {rec.text(run.task)}
      </p>
      {adding && (
        <AddVersion
          n={run.attempts.length + 1}
          base={rec.name(run.base)}
          busy={acting}
          onAdd={(p) =>
            void act(() => unwrap(api.compare.add({ id, pick: p, dispatchId: crypto.randomUUID() }))).then(
              (ok) => ok && setAdding(false),
            )
          }
          onCancel={() => setAdding(false)}
        />
      )}
      {error && <Notice tone="danger" message={error} onDismiss={() => setError(null)} testId="compare-error" />}
      {kept && (
        <Card tone="ok" testId="compare-kept">
          <Row
            icon="check"
            title={`What ${nameOf(kept)} made is in your project`}
            subtitle={`On ${rec.name(run.base)}, on this computer`}
            trailing={
              rest.length > 0 && (
                <Button disabled={acting} onClick={() => void archiveRest()} testId="compare-archive-rest">
                  Put the {rest.length === 1 ? 'other' : 'others'} away
                </Button>
              )
            }
          />
        </Card>
      )}
      {first && (
        <p className="tu-hint" data-testid="compare-verdict">
          {first.why}
          {first.chatId !== null && ' Look at its changes before you keep it.'}
        </p>
      )}
      {uncommitted > 0 && !error && (
        <p className="tu-hint" data-testid="compare-uncommitted">
          Your project has {uncommitted} changed {uncommitted === 1 ? "file that isn't" : "files that aren't"}{' '}
          committed. Keeping a version never writes over {uncommitted === 1 ? 'it' : 'them'}: if{' '}
          {uncommitted === 1 ? 'it is' : 'they are'} in the way, nothing happens and you are told.
        </p>
      )}

      <div className="side-grid">
        {run.attempts.map((a) => (
          <Version
            key={a.chatId}
            a={a}
            name={nameOf(a)}
            kept={kept === a}
            first={first?.chatId === a.chatId}
            canKeep={run.kept === null}
            acting={acting}
            onSee={() => see(a)}
            onOpen={() => onOpenChat(run.projectId, a.chatId)}
            onKeep={() => void keep(a)}
          />
        ))}
      </div>

      {shown && (
        <section ref={changes} tabIndex={-1} className="side-changes" aria-labelledby={`${base}c`}>
          <h2 className="tu-h" id={`${base}c`}>
            What they changed
          </h2>
          <div className="side-file">
            <label htmlFor={`${base}f`}>File</label>
            <Select id={`${base}f`} value={shown} onChange={(e) => setFile(e.target.value)} data-testid="compare-file">
              {files.map((f) => {
                const n = run.attempts.filter((a) => a.files.some((x) => x.path === f)).length;
                return (
                  <option key={f} value={f}>
                    {rec.path(f)} ({n} of {run.attempts.length})
                  </option>
                );
              })}
            </Select>
            <Button kind="quiet" size="sm" onClick={() => setFile(null)}>
              Hide changes
            </Button>
          </div>
          <div className="side-scroll">
            <div
              className="side-grid is-files"
              style={{ '--n': run.attempts.length } as CSSProperties}
              data-testid="compare-diffs"
            >
              {run.attempts.map((a) => (
                <Change key={a.chatId} id={id} a={a} name={nameOf(a)} path={shown} onError={setError} />
              ))}
            </div>
          </div>
        </section>
      )}
    </Page>
  );
}

function AddVersion({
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
  const builders = useBuilders();
  const [row, setRow] = useState<Pick>({ key: 0, who: builders[0]?.key ?? '', model: '' });
  const a = builders.find((x) => x.key === row.who) ?? builders[0];
  const models = useModels(a?.provider ?? '');
  return (
    <Card testId="compare-adding">
      <div className="side-pick">
        <PickFields
          n={n}
          who={a}
          model={row.model}
          builders={builders}
          models={models}
          onChange={(to) => setRow((r) => ({ ...r, ...to }))}
        />
      </div>
      <div className="work-adding">
        <p className="tu-hint">It gets the same job and starts from the last commit on {base}.</p>
        <div className="tu-buttons">
          <Button size="sm" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
          <Button
            kind="main"
            size="sm"
            disabled={!a || busy}
            onClick={() => a && onAdd(toPick(a, row.model, models))}
            testId="compare-more-go"
          >
            {busy ? 'Making its copy' : 'Start it'}
          </Button>
        </div>
      </div>
    </Card>
  );
}

const STATE: Record<CompareAttempt['state'], { state: WorkState; words: string }> = {
  working: { state: 'working', words: 'Working' },
  waiting: { state: 'waiting', words: 'Needs you' },
  done: { state: 'finished', words: 'Finished' },
  failed: { state: 'failed', words: 'Failed' },
  gone: { state: 'finished', words: 'Put away' },
};

function Version({
  a,
  name,
  kept,
  first,
  canKeep,
  acting,
  onSee,
  onOpen,
  onKeep,
}: {
  a: CompareAttempt;
  name: string;
  kept: boolean;
  /** The one to look at first. */
  first: boolean;
  canKeep: boolean;
  acting: boolean;
  onSee(): void;
  onOpen(): void;
  onKeep(): void;
}) {
  const rec = useRedactor();
  const added = a.files.reduce((n, f) => n + (f.added ?? 0), 0);
  const removed = a.files.reduce((n, f) => n + (f.removed ?? 0), 0);
  const ended = a.state === 'done' || a.state === 'failed';
  const tests = testWords(a);
  const says = a.state === 'working' ? null : oneLine(a.reply);
  // Once kept, its copy has nothing the project does not have too.
  const size = kept
    ? 'Its changes are in your project'
    : a.files.length
      ? `${a.files.length} ${a.files.length === 1 ? 'file' : 'files'} changed, ${added} ${added === 1 ? 'line' : 'lines'} added, ${removed} removed`
      : a.state === 'done'
        ? 'It changed nothing'
        : a.state === 'gone'
          ? 'Its changes went with its copy of the project'
          : 'No changes yet';
  return (
    <Card
      padded
      className="side-card"
      tone={kept ? 'ok' : 'default'}
      testId={`attempt-${a.chatId}`}
      role="group"
      aria-label={name}
    >
      <div className="side-head">
        <Face who={{ provider: a.provider }} dim={a.state === 'gone'} />
        <h2>{name}</h2>
        {kept ? (
          <Tag tone="ok" icon="check">
            Kept
          </Tag>
        ) : a.state === 'done' && a.files.length > 0 ? (
          <Tag tone={tests.tone} testId={`compare-ran-${a.chatId}`}>
            <span title={a.tests ? rec.text(a.tests.command) : undefined}>{tests.words}</span>
          </Tag>
        ) : (
          <StateMark state={STATE[a.state].state} label={STATE[a.state].words} />
        )}
      </div>
      {a.reason && <p className="side-says is-bad">{rec.text(a.reason)}</p>}
      {says && <p className="side-says">{rec.text(says)}</p>}
      <p className="side-size">
        {size}
        {a.ms !== null && a.state === 'done' && `, in ${tookWords(a.ms)}`}.
      </p>
      {a.state !== 'gone' && (
        <div className="tu-buttons">
          {canKeep && (
            <Button
              kind={first ? 'main' : 'plain'}
              disabled={!ended || !a.files.length || acting}
              title={!ended ? 'Wait until it has finished' : !a.files.length ? 'It changed nothing' : undefined}
              aria-label={`Keep this one: ${name}`}
              onClick={onKeep}
              testId={`compare-keep-${a.chatId}`}
            >
              Keep this one
            </Button>
          )}
          {a.files.length > 0 && (
            <Button kind="quiet" aria-label={`See changes: ${name}`} onClick={onSee} testId={`compare-see-${a.chatId}`}>
              See changes
            </Button>
          )}
          <Button
            kind={a.state === 'waiting' ? 'main' : 'quiet'}
            aria-label={`Open the chat of ${name}`}
            onClick={onOpen}
            testId={`compare-chat-${a.chatId}`}
          >
            Open chat
          </Button>
        </div>
      )}
    </Card>
  );
}

function Change({
  id,
  a,
  name,
  path,
  onError,
}: {
  id: string;
  a: CompareAttempt;
  name: string;
  path: string;
  onError(message: string): void;
}) {
  const [diff, setDiff] = useState<FileDiff | null>(null);
  const f = a.files.find((x) => x.path === path);
  // Read again when its line counts move, and not at every look.
  const mark = f ? `${f.added}:${f.removed}:${a.state}` : null;
  useEffect(() => {
    if (mark === null) return setDiff(null);
    let here = true;
    void unwrap(api.compare.diff({ id, chatId: a.chatId, path }))
      .then((d) => here && setDiff(d))
      .catch((e: unknown) => here && onError(say(e)));
    return () => {
      here = false;
    };
  }, [id, a.chatId, path, mark, onError]);
  return (
    <div className="side-change">
      <strong className="tu-hint">{name}</strong>
      {mark === null ? (
        <p className="side-none">Didn't change this file</p>
      ) : (
        diff?.path === path && <DiffView diff={diff} />
      )}
    </div>
  );
}
