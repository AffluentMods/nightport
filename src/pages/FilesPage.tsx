// Files and media: the pictures, sounds, 3D models and videos of my projects in one page. A press opens one large;
// Make one asks for a new one. Packs (my own and the official ones) are a page behind it.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CreateJobRecord, Project, ProjectAssetEntry } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { isTexture } from '../assetsFilter';
import { KIND, fmtBytes, isGlb, loadModel, useMedia } from '../components/assetMedia';
import { glbThumb } from '../components/glbThumb';
import { PacksPane } from '../components/PacksPane';
import { kindOf, makerOf, stateOf } from '../createWords';
import { useRedactor } from '../recording';
import {
  Button,
  Card,
  EmptyState,
  FailedState,
  Fold,
  Icon,
  LoadingState,
  Notice,
  Page,
  Row,
  SearchField,
  Section,
  Segments,
  Select,
  Switch,
} from '../ui';
import { FileDialog } from './files/FileDialog';
import { MakeDialog, type MakeStart } from './files/MakeDialog';
import { ago, say } from './project/words';
import './FilesPage.css';

type Kind = ProjectAssetEntry['kind'];
/** Every project, the folder they share (0), or one of them. */
type Where = 'all' | number;

/** Shown at once; the rest when asked. */
const SHOWN = 100;
/** As many files as Nightport reads. */
const READ_AT_MOST = 5000;
const LATELY = 6;
/** How often a page asks how something being made is going; only while there is one. */
const RUNNING_MS = 4000;

const samePath = (x: string) => x.replaceAll('\\', '/').toLowerCase();

function MediaCard({ a, showProject, onOpen }: { a: ProjectAssetEntry; showProject: boolean; onOpen(): void }) {
  const r = useRedactor();
  const ref = useRef<HTMLButtonElement>(null);
  const [seen, setSeen] = useState(false);
  const [shot, setShot] = useState<string | null>(null);
  // A file that isn't really a picture (damaged, or half written) shows its kind, not a broken image.
  const [broken, setBroken] = useState<string | null>(null);
  const drawn = a.kind === 'image' || isGlb(a);
  useEffect(() => {
    if (!drawn || !ref.current) return;
    const io = new IntersectionObserver(
      (es) => {
        if (!es.some((e) => e.isIntersecting)) return;
        setSeen(true);
        io.disconnect();
      },
      { rootMargin: '200px' },
    );
    io.observe(ref.current);
    return () => io.disconnect();
  }, [drawn]);
  const picture = useMedia(a, a.kind === 'image' && seen);
  useEffect(() => {
    if (!seen || !isGlb(a)) return;
    let live = true;
    void glbThumb(a.id, () => loadModel(a)).then((png) => live && setShot(png));
    return () => {
      live = false;
    };
  }, [seen, a]);
  const src = shot ?? (picture && broken !== picture ? picture : null);
  return (
    <button
      ref={ref}
      type="button"
      className="fm-card"
      title={r.path(a.relPath)}
      onClick={onOpen}
      data-testid={`asset-open-${a.id}`}
    >
      <span className={`fm-visual${a.kind === 'image' && src ? ' is-picture' : ''}`}>
        {src ? (
          <img
            src={src}
            alt=""
            draggable={false}
            className={shot ? undefined : 'recording-cover'}
            onError={() => setBroken(src)}
            onLoad={(e) => {
              const img = e.currentTarget;
              img.classList.toggle('is-small', !shot && Math.max(img.naturalWidth, img.naturalHeight) <= 128);
            }}
          />
        ) : (
          <Icon name={KIND[a.kind].icon} size={32} />
        )}
      </span>
      <b>{r.name(a.name)}</b>
      <span className="fm-sub">
        {showProject ? r.name(a.projectName) : `${a.ext.replace('.', '').toUpperCase()}, ${fmtBytes(a.bytes)}`}
      </span>
    </button>
  );
}

export function FilesPage({
  projects,
  projectId,
  making,
  onMaking,
  onBack,
  onAsk,
  onSettings,
  onError,
}: {
  projects: readonly Project[];
  /** The project open in the shell: the page starts on it. */
  projectId: number | null;
  /** The Make window is open. */
  making: boolean;
  onMaking(open: boolean): void;
  /** Back to the open project; absent without one. */
  onBack?(): void;
  /** A new chat in a project with these words in its box, not sent. */
  onAsk(projectId: number, words: string): void;
  /** Where the makers of pictures are set up. */
  onSettings(): void;
  onError(message: string): void;
}) {
  const r = useRedactor();
  const [where, setWhere] = useState<Where>(projectId ?? 'all');
  const [files, setFiles] = useState<ProjectAssetEntry[]>([]);
  const [jobs, setJobs] = useState<CreateJobRecord[]>([]);
  const [state, setState] = useState<'reading' | 'read' | 'failed'>('reading');
  const [kind, setKind] = useState<'all' | Kind>('all');
  const [query, setQuery] = useState('');
  const [textures, setTextures] = useState(false);
  const [shown, setShown] = useState(SHOWN);
  const [openId, setOpenId] = useState<string | null>(null);
  const [start, setStart] = useState<MakeStart | null>(null);
  const [packs, setPacks] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Another project in the shell, or none: the page starts over on it.
  const scope = useRef(projectId);
  useEffect(() => {
    if (scope.current === projectId) return;
    scope.current = projectId;
    setWhere(projectId ?? 'all');
  }, [projectId]);

  const ticket = useRef(0);
  const readFiles = useCallback(async () => {
    const mine = ++ticket.current;
    try {
      const list = await unwrap(api.artworkVault.listProjectAssets(where === 'all' ? undefined : { projectId: where }));
      if (mine !== ticket.current) return;
      setFiles(list);
      setState('read');
    } catch (e) {
      if (mine !== ticket.current) return;
      setState((s) => (s === 'read' ? s : 'failed'));
      onError(say(e));
    }
  }, [where, onError]);
  const readJobs = useCallback(
    () =>
      unwrap(api.createStudio.listJobs({ limit: 80 }))
        .then(setJobs)
        .catch(() => undefined),
    [],
  );
  useEffect(() => {
    setState('reading');
    setFiles([]);
    void readFiles();
  }, [readFiles]);
  useEffect(() => void readJobs(), [readJobs]);

  const running = jobs.filter((j) => j.status === 'running').length;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void readJobs(), RUNNING_MS);
    return () => clearInterval(timer);
  }, [running, readJobs]);
  // One was finished: its file is there now.
  const before = useRef(0);
  useEffect(() => {
    if (running < before.current) void readFiles();
    before.current = running;
  }, [running, readFiles]);

  useEffect(() => setShown(SHOWN), [where, kind, query, textures]);
  const q = query.trim().toLowerCase();
  const matching = useMemo(
    () =>
      files.filter(
        (a) =>
          (textures || !isTexture(a)) && (!q || `${a.name}\n${a.relPath}\n${a.projectName}`.toLowerCase().includes(q)),
      ),
    [files, textures, q],
  );
  const filtered = kind === 'all' ? matching : matching.filter((a) => a.kind === kind);
  const textureCount = useMemo(() => files.filter(isTexture).length, [files]);
  const of = (k: Kind) => matching.filter((a) => a.kind === k).length;
  const open = openId === null ? null : (files.find((a) => a.id === openId) ?? null);

  const here = jobs.filter((j) => where === 'all' || (where !== 0 && j.gameId === String(where)));
  const waiting = here.filter((j) => j.status === 'pending_approval');
  const lately = here.filter((j) => j.status !== 'pending_approval').slice(0, 40);
  const nameOf = (id: string | null) => {
    const p = projects.find((x) => String(x.id) === id);
    return p ? r.name(p.name) : "Nightport's own folder";
  };

  const makeAnother = (a: ProjectAssetEntry) => {
    const job = jobs.find((j) => j.outputPath && samePath(j.outputPath) === samePath(a.absPath));
    setOpenId(null);
    if (job) {
      setStart({
        kind: job.assetKind === 'sfx' ? 'sound' : job.assetKind === 'picture' ? 'picture' : '3d',
        prompt: job.prompt,
      });
      onMaking(true);
    } else onAsk(a.projectId, `Look at ${a.relPath} and make another ${KIND[a.kind].word} like it, but: `);
  };
  const answer = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
    } catch (e) {
      onError(say(e));
    } finally {
      setBusy(false);
      void readJobs();
    }
  };
  const make = () => {
    setStart(null);
    onMaking(true);
  };
  const openProject = projects.find((p) => p.id === projectId);

  if (packs)
    return (
      <Page
        wide
        title="Packs"
        subtitle="Sets of ready-made files: your own, and the official ones you can add to a project."
        back={{ label: 'Files and media', onClick: () => setPacks(false) }}
        testId="packs-page"
      >
        <PacksPane
          projectId={projectId}
          scopedId={projectId}
          projectName={openProject ? r.name(openProject.name) : 'this project'}
          onError={onError}
        />
      </Page>
    );

  const makeButton = (testId: string) => (
    <Button kind="main" icon="sparkle" onClick={make} testId={testId}>
      Make one
    </Button>
  );
  const jobLine = (j: CreateJobRecord) =>
    [`${kindOf(j)} by ${makerOf(j)}`, where === 'all' ? nameOf(j.gameId) : null].filter(Boolean).join(', ');

  return (
    <Page
      wide
      title="Files and media"
      subtitle="Pictures, sounds and 3D models in your projects."
      back={onBack && openProject ? { label: r.name(openProject.name), onClick: onBack } : undefined}
      actions={makeButton('assets-make')}
      testId="assets-hub-pane"
    >
      {notice && <Notice message={notice} tone="ok" onDismiss={() => setNotice(null)} testId="files-notice" />}

      {waiting.length > 0 && (
        <Section title="Waiting for your yes">
          <Card>
            {waiting.map((j) => (
              <Row
                key={j.id}
                title={r.text(j.prompt)}
                subtitle={`${jobLine(j)}, about $${j.estimatedUsd.toFixed(2)}. Nothing was sent yet`}
                trailing={
                  <>
                    <Button
                      size="sm"
                      kind="quiet"
                      disabled={busy}
                      onClick={() => void answer(() => unwrap(api.createStudio.denyJob({ jobId: j.id })))}
                    >
                      No
                    </Button>
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => void answer(() => unwrap(api.createStudio.approveJob({ jobId: j.id })))}
                    >
                      Make it
                    </Button>
                  </>
                }
                testId={`create-approval-card-${j.id}`}
              />
            ))}
          </Card>
        </Section>
      )}

      <div className="fm-tools">
        <Segments
          label="Which kind"
          value={kind}
          onChange={(k) => setKind(k as typeof kind)}
          options={[
            { value: 'all', label: 'All', testId: 'files-kind-all' },
            { value: 'image', label: 'Pictures', count: of('image'), testId: 'files-kind-image' },
            { value: 'audio', label: 'Sounds', count: of('audio'), testId: 'files-kind-audio' },
            { value: '3d', label: '3D', count: of('3d'), testId: 'files-kind-3d' },
            { value: 'video', label: 'Video', count: of('video'), testId: 'files-kind-video' },
          ]}
        />
        <Select
          value={String(where)}
          onChange={(e) => setWhere(e.target.value === 'all' ? 'all' : Number(e.target.value))}
          aria-label="Files of which project"
          data-testid="assets-scope"
        >
          <option value="all">All projects</option>
          {projects
            .filter((p) => !p.general)
            .map((p) => (
              <option key={p.id} value={String(p.id)}>
                {r.name(p.name)}
              </option>
            ))}
          <option value="0">Shared by all projects</option>
        </Select>
        <SearchField
          value={query}
          onChange={setQuery}
          placeholder="Find a file"
          label="Find a file by its name or folder"
          testId="assets-search"
        />
      </div>

      <div data-testid="assets-all-view" className="fm-files">
        {state === 'failed' ? (
          <FailedState
            title="Your files could not be read"
            body="The folders may be away, or the disk busy."
            onRetry={() => {
              setState('reading');
              void readFiles();
            }}
          />
        ) : state === 'reading' ? (
          <LoadingState title="Looking through your folders..." testId="assets-reading" />
        ) : files.length === 0 ? (
          <EmptyState
            icon="image"
            title={where === 0 ? 'Nothing is shared yet' : 'No pictures, sounds or models yet'}
            body={
              where === 0
                ? 'Open a file and choose Save to Shared, or put files in the shared folder yourself.'
                : `Files in the assets folder of ${where === 'all' ? 'a project' : 'this project'} show here by themselves. You can also make one.`
            }
            action={where === 0 ? undefined : makeButton('assets-empty-create')}
            testId="assets-empty"
          />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon="search"
            title="Nothing matches"
            body={`${files.length === 1 ? 'The one file here is' : `All ${files.length.toLocaleString('en-US')} files here are`} hidden by what you chose above${textures ? '' : ', or are textures'}.`}
            action={
              <Button
                onClick={() => {
                  setQuery('');
                  setKind('all');
                  setTextures(true);
                }}
                testId="assets-clear-filters"
              >
                Show all files
              </Button>
            }
            testId="assets-no-match"
          />
        ) : (
          <>
            <div className="fm-grid">
              {filtered.slice(0, shown).map((a) => (
                <MediaCard key={a.id} a={a} showProject={where === 'all'} onOpen={() => setOpenId(a.id)} />
              ))}
            </div>
            {filtered.length > shown && (
              <Button className="fm-start" onClick={() => setShown((n) => n + SHOWN)} testId="assets-show-more">
                Show more ({(filtered.length - shown).toLocaleString('en-US')} left)
              </Button>
            )}
          </>
        )}
      </div>

      {lately.length > 0 && (
        <Section title="Made lately" testId="create-recent">
          <Card>
            {lately.slice(0, LATELY).map((j) => (
              <MadeRow key={j.id} j={j} line={jobLine(j)} />
            ))}
          </Card>
          {lately.length > LATELY && (
            <Fold summary={`${lately.length - LATELY} older ones`}>
              <Card>
                {lately.slice(LATELY).map((j) => (
                  <MadeRow key={j.id} j={j} line={jobLine(j)} />
                ))}
              </Card>
            </Fold>
          )}
        </Section>
      )}

      <Fold summary="More" testId="files-more">
        <Card>
          <Row
            icon="folder"
            title="Packs"
            subtitle="Your own sets of files, and the official ones"
            chevron
            onClick={() => setPacks(true)}
            testId="files-packs"
          />
          {textureCount > 0 && (
            <Row
              icon="image"
              title="Show textures and skins too"
              subtitle={`${textureCount.toLocaleString('en-US')} here. They are parts of models mostly`}
              trailing={
                <Switch
                  checked={textures}
                  onChange={setTextures}
                  label="Show textures and skins too"
                  testId="assets-textures"
                />
              }
            />
          )}
          <Row
            icon="folderOut"
            title="Open the shared folder"
            subtitle="What you put there, every project can use"
            onClick={() => void unwrap(api.artworkVault.openShared()).catch((e: unknown) => onError(say(e)))}
            testId="assets-open-shared"
          />
          <Row
            icon="refresh"
            title="Look again"
            subtitle="When you just put files in a folder"
            onClick={() => void readFiles()}
            testId="assets-look-again"
          />
        </Card>
        <p className="fm-note" data-testid="assets-source">
          {where === 0
            ? 'These files are in your shared folder. '
            : 'These files are in the assets folder of each project. '}
          Where one is from, and its licence, is in provenance.md there when that is known. Nothing on this page deletes
          a file.
          {files.length >= READ_AT_MOST && ' Nightport shows the first 5,000; the folder has the rest.'}
        </p>
      </Fold>

      {open && (
        <FileDialog
          key={open.id}
          a={open}
          projects={projects}
          onAgain={() => makeAnother(open)}
          onCopied={() => void readFiles()}
          onClose={() => setOpenId(null)}
        />
      )}
      {making && (
        <MakeDialog
          key={start?.prompt ?? ''}
          projects={projects}
          projectId={typeof where === 'number' && where > 0 ? where : projectId}
          start={start}
          onAsk={onAsk}
          onSettings={onSettings}
          onStarted={(words) => {
            onMaking(false);
            setNotice(words);
            void readJobs();
            void readFiles();
          }}
          onClose={() => onMaking(false)}
        />
      )}
    </Page>
  );
}

function MadeRow({ j, line }: { j: CreateJobRecord; line: string }) {
  const r = useRedactor();
  const cost = j.status === 'completed' && j.actualUsd > 0 ? `, $${j.actualUsd.toFixed(2)}` : '';
  return (
    <Row
      title={r.text(j.prompt)}
      subtitle={
        <>
          {line}, {ago(j.updatedAt)}
          {cost}
          {j.outputPath ? <span className="fm-path">{r.path(j.outputPath)}</span> : null}
          {j.error ? <span className="fm-path">{r.text(j.error)}</span> : null}
        </>
      }
      trailing={<span className={`fm-state is-${j.status}`}>{stateOf(j)}</span>}
      testId={`made-${j.id}`}
    />
  );
}
