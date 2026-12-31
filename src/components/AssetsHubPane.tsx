// The Assets area: In my projects (the files in projects' assets/ folders and Make's runs, with one
// file's details beside them), My packs (my own installed packs and the Official Cloud catalog), and
// Make (a chat for pictures; Tripo3D, Meshy and ElevenLabs for models and sounds). Opened inside a
// project, every tab is scoped to it, with a pill to see all projects.
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import type { CreateJobRecord, Project, ProjectAssetEntry } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { ArtworkVaultPane, GlbPreviewCanvas } from './ArtworkVaultPane';
import { AssetDetails } from './AssetDetails';
import { KIND, fmtBytes, isGlb, kindWords, loadModel, useMedia } from './assetMedia';
import { glbThumb } from './glbThumb';
import { isTexture } from '../assetsFilter';
import { kindOf, makerOf, stateOf } from '../createWords';
import { CreateStudioPane, type MakeStart } from './CreateStudioPane';
import { OfficialCloudPane } from './OfficialCloudPane';
import { Icon } from './Icon';
import { LoadFailed } from './LoadFailed';
import { Select } from './Select';
import './studio.css';
import './assets.css';

export type AssetsTab = 'all' | 'vault' | 'create';

/** One asset as a media card: its picture (on a checkerboard, so transparency shows), or its kind. */
function MediaCard({
  a,
  chosen,
  copied,
  onCopy,
  onChoose,
  showProject,
}: {
  a: ProjectAssetEntry;
  /** Its details are the ones shown beside the grid. */
  chosen: boolean;
  copied: boolean;
  onCopy(): void;
  onChoose(): void;
  /** Say which project it's in (when more than one project is shown). */
  showProject: boolean;
}) {
  const rec = useRedactor();
  const ref = useRef<HTMLElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || (a.kind !== 'image' && !isGlb(a))) return;
    const io = new IntersectionObserver(
      (es) => {
        if (es.some((e) => e.isIntersecting)) {
          setSeen(true);
          io.disconnect();
        }
      },
      { rootMargin: '200px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [a.kind]);
  const picture = useMedia(a, a.kind === 'image' && seen);
  // A .glb is drawn once, at a three-quarter angle, when its card comes into view.
  const [shot, setShot] = useState<string | null>(null);
  // A file that isn't really a picture (damaged, or half written) shows its kind, not a broken image.
  const [broken, setBroken] = useState<string | null>(null);
  useEffect(() => {
    if (!seen || !isGlb(a)) return;
    let live = true;
    void glbThumb(a.id, () => loadModel(a)).then((png) => live && setShot(png));
    return () => {
      live = false;
    };
  }, [seen, a]);
  const k = KIND[a.kind];
  const visual = (
    <>
      {shot ? (
        <img src={shot} alt="" className="glb-shot" draggable={false} data-testid={`asset-shot-${a.id}`} />
      ) : picture && broken !== picture ? (
        <img
          src={picture}
          alt=""
          className="recording-cover"
          draggable={false}
          onError={() => setBroken(picture)}
          onLoad={(e) => {
            const img = e.currentTarget;
            if (Math.max(img.naturalWidth, img.naturalHeight) <= 128) img.classList.add('small-picture');
          }}
        />
      ) : (
        <Icon name={k.icon} size={36} />
      )}
    </>
  );
  const visualClass = `media-visual kind-${a.kind} ${a.kind === 'image' ? 'checker' : ''} ${shot ? 'studio' : ''}`;
  // The picture is the way in: a press shows its details beside the grid. Name and size under it, the
  // path behind Copy path, as an asset store shows a card.
  return (
    <article ref={ref} className={`asset-card media-card${chosen ? ' chosen' : ''}`} data-testid={`asset-card-${a.id}`}>
      <button
        type="button"
        className={`${visualClass} media-open`}
        onClick={onChoose}
        aria-pressed={chosen}
        aria-label={`About ${rec.name(a.name)}`}
        data-testid={`asset-open-${a.id}`}
      >
        {visual}
      </button>
      <div className="media-body">
        <div className="media-text">
          <strong
            className="asset-card-name"
            title={`${rec.name(a.name)}
${rec.path(a.relPath)}`}
          >
            {rec.name(a.name)}
          </strong>
          <span className="asset-card-sub">
            {kindWords(a)} · <span className="media-size">{fmtBytes(a.bytes)}</span>
            {showProject ? <> · {rec.name(a.projectName)}</> : null}
          </span>
        </div>
        <button
          type="button"
          className="ghost small icon-only media-copy"
          onClick={onCopy}
          aria-label={copied ? 'Copied path' : `Copy path of ${rec.name(a.name)}`}
          title={copied ? 'Copied' : `Copy path: ${rec.path(a.relPath)}`}
        >
          <Icon name={copied ? 'check' : 'copy'} size={14} />
        </button>
      </div>
    </article>
  );
}

/** The card of the file whose details show. */
const chosenCard = () => document.querySelector<HTMLElement>('.asset-card.chosen .media-open');

/**
 * A picture large, or a sound playing, over the page. Esc, the button or a press beside it closes it. A real modal
 * dialog, so Tab stays in it; what I pressed to open it has the focus again after.
 */
function MediaPreview({ a, onClose }: { a: ProjectAssetEntry; onClose(): void }) {
  const rec = useRedactor();
  const glb = isGlb(a);
  const url = useMedia(a, !glb);
  const [broken, setBroken] = useState(false);
  const load = useCallback(() => loadModel(a), [a]);
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const d = dialog.current!;
    const opener = document.activeElement;
    d.showModal();
    close.current?.focus();
    return () => {
      d.close();
      // The list may have been read again meanwhile, and the button I came from with it.
      const back =
        opener instanceof HTMLElement && opener !== document.body && opener.isConnected ? opener : chosenCard();
      back?.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className="media-preview-dialog"
      aria-label={`Preview of ${rec.name(a.name)}`}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
      data-testid="asset-preview"
    >
      <div className="media-preview">
        <div className="media-preview-head">
          <strong title={rec.name(a.name)}>{rec.name(a.name)}</strong>
          <button ref={close} type="button" className="ghost icon-only" aria-label="Close preview" onClick={onClose}>
            <Icon name="x" size={16} />
          </button>
        </div>
        {glb ? (
          <div className="media-preview-model">
            <GlbPreviewCanvas assetId={a.id} load={load} />
          </div>
        ) : url === undefined ? (
          <p className="muted">Loading the file</p>
        ) : url === null ? (
          <p className="muted">This file is too big to preview here (over 4 MB), or it can&apos;t be read.</p>
        ) : broken ? (
          <p className="muted">This picture can&apos;t be shown. The file may be damaged.</p>
        ) : a.kind === 'image' ? (
          <div className="media-preview-picture checker">
            <img
              src={url}
              alt=""
              className="recording-cover"
              onError={() => setBroken(true)}
              onLoad={(e) => {
                const img = e.currentTarget;
                if (Math.max(img.naturalWidth, img.naturalHeight) <= 128) img.classList.add('small-picture');
              }}
            />
          </div>
        ) : (
          <audio src={url} controls autoPlay className="media-preview-audio" />
        )}
      </div>
    </dialog>
  );
}

const TABS: readonly (readonly [AssetsTab, string])[] = [
  ['all', 'In my projects'],
  ['vault', 'My packs'],
  ['create', 'Make'],
];

/** Which projects a tab shows: only the open one, or every project. */
export type AssetsScope = 'project' | 'all' | 'shared';

export function AssetsHubPane({
  initialTab = 'all',
  projectId = null,
  onTabChange,
  onAsk,
  onError,
}: {
  initialTab?: AssetsTab;
  /** The project open in the shell; every tab starts scoped to it. Null: no project open. */
  projectId?: number | null;
  onTabChange?(tab: AssetsTab): void;
  /** A new chat in a project with these words in its box, not sent. */
  onAsk(projectId: number, words: string): void;
  onError(message: string): void;
}) {
  const rec = useRedactor();
  const [tab, setTabState] = useState<AssetsTab>(initialTab);
  const [scope, setScope] = useState<AssetsScope>(projectId != null ? 'project' : 'all');
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectAssets, setProjectAssets] = useState<ProjectAssetEntry[]>([]);
  const [jobs, setJobs] = useState<CreateJobRecord[]>([]);
  /** Whether the files below were read at all: an empty list means nothing before that. */
  const [loaded, setLoaded] = useState<'no' | 'yes' | 'failed'>('no');
  const [kindFilter, setKindFilter] = useState<'all' | ProjectAssetEntry['kind']>('all');
  // Textures and generated skin sets (flat colour squares mostly) are hidden by default, so the grid
  // shows the models, art and sounds; one click shows them again.
  const [hideTextures, setHideTextures] = useState(true);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState<ProjectAssetEntry | null>(null);
  /** The file whose details show; the first one when I haven't chosen, or mine is filtered out. */
  const [chosenId, setChosenId] = useState<string | null>(null);
  /** With every project shown: only this one's files ('' for all). */
  const [onlyProject, setOnlyProject] = useState('');
  const [packCount, setPackCount] = useState<number | null>(null);
  /** What Make opens with, when I asked for another one like a file. */
  const [makeStart, setMakeStart] = useState<MakeStart | null>(null);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const split = useRef<HTMLDivElement>(null);
  const side = useRef<HTMLDivElement>(null);
  /** Shows a file's details. With no room beside the files they open over them, so I am taken there. */
  const choose = (id: string) => {
    setChosenId(id);
    requestAnimationFrame(() => {
      if (!split.current || !side.current) return;
      if (getComputedStyle(split.current).gridTemplateColumns.split(' ').length > 1) return;
      side.current.focus({ preventScroll: true });
      side.current.scrollIntoView({ block: 'start' });
    });
  };

  useEffect(() => {
    setTabState(initialTab);
  }, [initialTab]);

  // Opening another project (or none) starts over in its scope.
  useEffect(() => {
    setScope(projectId != null ? 'project' : 'all');
    setOnlyProject('');
  }, [projectId]);

  // Read again when I come back from My packs, where packs come and go.
  useEffect(() => {
    void unwrap(api.artworkVault.listPacks())
      .then((p) => setPackCount(p.length))
      .catch(() => setPackCount(null));
  }, [tab]);

  /** Scoped to the open project: every tab shows and targets it alone. */
  const shared = tab === 'all' && scope === 'shared';
  const request = useRef(0);
  const scopedId = shared ? 0 : projectId != null && scope === 'project' ? projectId : null;

  const setTab = (next: AssetsTab) => {
    if (scope === 'shared' && next !== 'all') setScope(projectId != null ? 'project' : 'all');
    setTabState(next);
    onTabChange?.(next);
  };

  const loadAllAssets = useCallback(async () => {
    const ticket = ++request.current;
    setLoading(true);
    try {
      const [projs, files, jobList] = await Promise.all([
        unwrap(api.projects.list()),
        unwrap(api.artworkVault.listProjectAssets(scopedId != null ? { projectId: scopedId } : undefined)),
        unwrap(api.createStudio.listJobs({ limit: 80 })),
      ]);
      if (ticket !== request.current) return;
      setProjects(projs);
      setProjectAssets(files);
      setJobs(jobList);
      setLoaded('yes');
    } catch (e) {
      if (ticket !== request.current) return;
      setLoaded((cur) => (cur === 'yes' ? cur : 'failed'));
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      if (ticket === request.current) setLoading(false);
    }
  }, [onError, scopedId]);

  useEffect(() => {
    if (tab === 'all') void loadAllAssets();
    else if (projectId != null && projects.length === 0)
      void unwrap(api.projects.list())
        .then(setProjects)
        .catch(() => undefined);
  }, [tab, loadAllAssets, projectId, projects.length]);

  const openProject = projectId != null ? (projects.find((p) => p.id === projectId) ?? null) : null;
  const openName = openProject ? rec.name(openProject.name) : 'this project';

  const [shown, setShown] = useState(100);
  useEffect(() => setShown(100), [shared, query, kindFilter, hideTextures]);
  const filteredAssets = useMemo(() => {
    const q = query.trim().toLowerCase();
    return projectAssets.filter((a) => {
      if (scopedId != null && a.projectId !== scopedId) return false;
      if (scopedId == null && onlyProject && a.projectId !== Number(onlyProject)) return false;
      if (kindFilter !== 'all' && a.kind !== kindFilter) return false;
      if (hideTextures && isTexture(a)) return false;
      if (
        q &&
        !a.name.toLowerCase().includes(q) &&
        !a.relPath.toLowerCase().includes(q) &&
        !a.projectName.toLowerCase().includes(q)
      )
        return false;
      return true;
    });
  }, [projectAssets, kindFilter, query, hideTextures, scopedId, onlyProject]);
  const chosen =
    (shared ? filteredAssets.slice(0, shown) : filteredAssets).find((a) => a.id === chosenId) ??
    filteredAssets[0] ??
    null;
  const withAssets = useMemo(
    () => projects.filter((p) => projectAssets.some((a) => a.projectId === p.id)),
    [projects, projectAssets],
  );
  const inScope = useMemo(
    () => projectAssets.filter((a) => scopedId == null || a.projectId === scopedId).length,
    [projectAssets, scopedId],
  );
  const textureCount = useMemo(
    () => projectAssets.filter((a) => (scopedId == null || a.projectId === scopedId) && isTexture(a)).length,
    [projectAssets, scopedId],
  );

  const completedJobs = useMemo(
    () =>
      jobs.filter(
        (j) =>
          (j.status === 'completed' || j.status === 'running' || j.status === 'pending_approval') &&
          (scopedId == null || j.gameId === String(scopedId)),
      ),
    [jobs, scopedId],
  );

  const copyPath = (id: string, absPath: string) => {
    void navigator.clipboard
      .writeText(absPath)
      .then(() => {
        setCopiedId(id);
        setTimeout(() => setCopiedId((c) => (c === id ? null : c)), 1400);
      })
      .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));
  };

  /** Another one like it: with the words it was made from when Make made it, else a chat looks at it. */
  const makeAnother = (a: ProjectAssetEntry) => {
    const same = (x: string) => x.replaceAll('\\', '/').toLowerCase();
    const job = jobs.find((j) => j.outputPath && same(j.outputPath) === same(a.absPath));
    if (job) {
      setMakeStart({ kind: job.assetKind === 'sfx' ? 'sound' : '3d', prompt: job.prompt, key: Date.now() });
      setTab('create');
    } else onAsk(a.projectId, `Look at ${a.relPath} and make another ${KIND[a.kind].word} like it, but: `);
  };

  const counts: Partial<Record<AssetsTab, number>> = {
    ...(loaded === 'yes' ? { all: inScope } : {}),
    ...(packCount !== null ? { vault: packCount } : {}),
  };

  /** Arrow keys, Home and End move between the tabs, as a tablist does. */
  const onTabKey = (e: ReactKeyboardEvent, at: number) => {
    const last = TABS.length - 1;
    const to =
      e.key === 'ArrowRight'
        ? at === last
          ? 0
          : at + 1
        : e.key === 'ArrowLeft'
          ? at === 0
            ? last
            : at - 1
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? last
              : -1;
    if (to < 0) return;
    e.preventDefault();
    const id = TABS[to]![0];
    setTab(id);
    tabRefs.current[id]?.focus();
  };

  return (
    <section className="assets-hub" data-testid="assets-hub-pane">
      <header className="assets-hub-bar">
        <h1>Assets</h1>
        <div className="assets-tabs" role="tablist" aria-label="Assets sections">
          {TABS.map(([id, label], i) => (
            <button
              key={id}
              ref={(el) => {
                tabRefs.current[id] = el;
              }}
              type="button"
              role="tab"
              id={`assets-tab-${id}`}
              aria-selected={tab === id}
              aria-controls="assets-tabpanel"
              tabIndex={tab === id ? 0 : -1}
              className="assets-tab"
              onClick={() => setTab(id)}
              onKeyDown={(e) => onTabKey(e, i)}
              data-testid={`assets-tab-${id}`}
            >
              {label}
              {counts[id] != null ? ` (${counts[id]})` : ''}
            </button>
          ))}
        </div>
        <span className="spacer" />
        {(tab === 'all' || projectId != null) && (
          <div className="segmented assets-scope" role="group" aria-label="Which projects" data-testid="assets-scope">
            {projectId != null && (
              <button
                type="button"
                aria-pressed={scope === 'project'}
                onClick={() => setScope('project')}
                title={`Only ${openName}`}
                data-testid="assets-scope-project"
              >
                This project
              </button>
            )}
            <button
              type="button"
              aria-pressed={scope === 'all'}
              onClick={() => setScope('all')}
              data-testid="assets-scope-all"
            >
              All projects
            </button>
            {tab === 'all' && (
              <button
                type="button"
                aria-pressed={shared}
                data-testid="assets-scope-shared"
                onClick={() => {
                  setScope('shared');
                  setOnlyProject('');
                }}
              >
                Shared
              </button>
            )}
          </div>
        )}
        {tab === 'all' && (
          <button type="button" className="secondary small" disabled={loading} onClick={() => void loadAllAssets()}>
            <Icon name="refresh" size={13} />
            {loading ? 'Looking...' : 'Look again'}
          </button>
        )}
        {tab !== 'create' && (
          <button
            type="button"
            className="primary small"
            onClick={() => {
              setMakeStart(null);
              setTab('create');
            }}
            data-testid="assets-make"
          >
            <Icon name="sparkle" size={13} />
            Make something
          </button>
        )}
      </header>

      <div
        className="assets-hub-body"
        role="tabpanel"
        id="assets-tabpanel"
        aria-labelledby={`assets-tab-${tab}`}
        tabIndex={-1}
      >
        {tab === 'all' && (
          <section className="assets-page-wrap">
            <div className="assets-page assets-all-page" data-testid="assets-all-view">
              {shared ? (
                <div className="assets-head">
                  <div>
                    <h2>Shared assets</h2>
                    <p className="page-intro">
                      All local chats can use these files. Add scans, videos or complete texture sets in the shared
                      folder, then choose Look again.{' '}
                      {projectAssets.length >= 5000 &&
                        'Showing up to 5,000 files. Open the folder for the full library.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => void unwrap(api.artworkVault.openShared()).catch((e) => onError(String(e)))}
                  >
                    Open shared folder
                  </button>
                </div>
              ) : (
                scopedId != null && (
                  <div className="assets-head">
                    <div>
                      <h2>Assets in {openName}</h2>
                      <p className="page-intro">
                        The 3D models, pictures, videos and sounds in this project&apos;s <code>assets/</code> folder,
                        and what Make made for it.
                      </p>
                    </div>
                  </div>
                )
              )}

              <div className="assets-filters">
                <input
                  type="search"
                  className="text-input"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={scopedId != null ? 'Filter by name or folder' : 'Filter by name, folder or project'}
                  aria-label="Filter project assets"
                  data-testid="assets-search"
                />
                {scopedId == null && withAssets.length > 1 && (
                  <Select
                    className="text-input assets-project"
                    value={onlyProject}
                    onChange={(e) => setOnlyProject(e.target.value)}
                    aria-label="Which project"
                    data-testid="assets-only-project"
                  >
                    <option value="">All projects</option>
                    {withAssets.map((p) => (
                      <option key={p.id} value={String(p.id)}>
                        {rec.name(p.name)}
                      </option>
                    ))}
                  </Select>
                )}
                <div className="segmented" role="group" aria-label="Asset type">
                  {(
                    [
                      ['all', 'All'],
                      ['image', KIND.image.label],
                      ['3d', KIND['3d'].label],
                      ['audio', KIND.audio.label],
                      ['video', KIND.video.label],
                    ] as const
                  ).map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={kindFilter === k}
                      className={kindFilter === k ? 'on' : ''}
                      onClick={() => setKindFilter(k)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {textureCount > 0 && (
                  <label className="assets-hide-textures">
                    <input
                      type="checkbox"
                      role="switch"
                      className="switch"
                      checked={hideTextures}
                      onChange={(e) => setHideTextures(e.target.checked)}
                      data-testid="assets-hide-textures"
                    />
                    Hide textures and skins ({textureCount})
                  </label>
                )}
              </div>

              {loaded === 'failed' ? (
                <LoadFailed what="your assets" onRetry={() => void loadAllAssets()} />
              ) : loaded === 'no' ? (
                <p className="muted assets-reading" role="status" data-testid="assets-reading">
                  Looking through your projects...
                </p>
              ) : filteredAssets.length === 0 && inScope > 0 ? (
                <div className="set-card assets-empty" data-testid="assets-no-match">
                  <strong>Nothing matches</strong>
                  <p className="muted">
                    {inScope === 1 ? 'The one asset here is' : `All ${inScope} assets here are`} hidden by the filters.
                  </p>
                  <div className="assets-empty-actions">
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => {
                        setQuery('');
                        setKindFilter('all');
                        setHideTextures(false);
                        setOnlyProject('');
                      }}
                      data-testid="assets-clear-filters"
                    >
                      Clear filters
                    </button>
                  </div>
                </div>
              ) : shared && !filteredAssets.length ? (
                <div className="set-card assets-empty">
                  <strong>No shared files yet</strong>
                  <p>
                    Choose Save to Shared on a project asset, or copy files into the shared folder. Keep related files
                    together.
                  </p>
                </div>
              ) : filteredAssets.length === 0 ? (
                <div className="set-card assets-empty" data-testid="assets-empty">
                  <strong>{scopedId != null ? `No assets in ${openName} yet.` : 'No project assets yet'}</strong>
                  <p className="muted">
                    Models, pictures, videos and sounds in
                    {scopedId != null ? " this project's " : " your projects' "}
                    <code>assets/</code> folders appear here automatically.
                  </p>
                  <div className="assets-empty-actions">
                    <button
                      type="button"
                      className="primary"
                      onClick={() => setTab('create')}
                      data-testid="assets-empty-create"
                    >
                      <Icon name="sparkle" size={14} />
                      Make something
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => setTab('vault')}
                      data-testid="assets-empty-vault"
                    >
                      Open my packs
                    </button>
                  </div>
                </div>
              ) : (
                <div className="assets-split" ref={split}>
                  <div className="assets-grid media-grid">
                    {(shared ? filteredAssets.slice(0, shown) : filteredAssets).map((a) => (
                      <MediaCard
                        key={a.id}
                        a={a}
                        chosen={chosen?.id === a.id}
                        copied={copiedId === a.id}
                        onCopy={() => copyPath(a.id, a.absPath)}
                        onChoose={() => choose(a.id)}
                        showProject={scopedId == null}
                      />
                    ))}
                    {shared && filteredAssets.length > shown && (
                      <button type="button" className="secondary" onClick={() => setShown((n) => n + 100)}>
                        Show more ({filteredAssets.length - shown} left)
                      </button>
                    )}
                  </div>
                  {chosen && (
                    <div
                      ref={side}
                      className={`assets-side ${chosenId === chosen.id ? 'picked' : ''}`}
                      tabIndex={-1}
                      role="group"
                      aria-label="The file you chose"
                    >
                      <button
                        type="button"
                        className="ghost small assets-back"
                        onClick={() => {
                          const card = chosenCard();
                          setChosenId(null);
                          card?.focus();
                        }}
                        data-testid="assets-back"
                      >
                        <Icon name="chevronLeft" size={13} />
                        Back to the files
                      </button>
                      <AssetDetails
                        key={chosen.id}
                        a={chosen}
                        projects={projects}
                        onLarge={() => setPreviewing(chosen)}
                        onAgain={() => makeAnother(chosen)}
                        onCopied={() => void loadAllAssets()}
                        onError={onError}
                      />
                    </div>
                  )}
                </div>
              )}

              {loaded === 'yes' && inScope > 0 && (
                <p className="assets-source" data-testid="assets-source">
                  {shared ? (
                    'These files are in your shared folder.'
                  ) : (
                    <>
                      These files are in <code>assets/</code> in {scopedId != null ? 'this project' : 'each project'}.
                    </>
                  )}{' '}
                  Where one came from and its licence are in <code>provenance.md</code> there, when that is known.
                  Nothing on this page deletes a file. To remove one, choose Show in folder and check first where it is
                  used.
                </p>
              )}

              {completedJobs.length > 0 && (
                <div className="assets-jobs">
                  <h2>Made here lately</h2>
                  <ul className="assets-job-list">
                    {completedJobs.slice(0, 12).map((j) => (
                      <li key={j.id} className="assets-job-row">
                        <div>
                          <strong title={rec.text(j.prompt)}>{rec.text(j.prompt.slice(0, 90))}</strong>
                          <small className="muted">
                            {makerOf(j)} · {kindOf(j)} · {stateOf(j)}
                            {j.outputPath ? ` · ${rec.path(j.outputPath)}` : ''}
                          </small>
                        </div>
                        {j.outputPath && (
                          <button
                            type="button"
                            className="secondary small"
                            onClick={() => copyPath(j.id, j.outputPath!)}
                          >
                            <Icon name={copiedId === j.id ? 'check' : 'copy'} size={12} />
                            {copiedId === j.id ? 'Copied' : 'Copy path'}
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </section>
        )}

        {previewing && <MediaPreview a={previewing} onClose={() => setPreviewing(null)} />}
        {tab === 'vault' && (
          <VaultStore projectId={projectId} scopedId={scopedId} projectName={openName} onError={onError} />
        )}
        {tab === 'create' && (
          <CreateStudioPane
            key={makeStart?.key ?? 0}
            projectId={projectId}
            scopedId={scopedId}
            start={makeStart}
            onAsk={onAsk}
            onError={onError}
          />
        )}
      </div>
    </section>
  );
}

const StudioLibrary = lazy(() => import('./library/StudioLibrary'));
type VaultView = 'cloud' | 'local' | 'library';

/** My packs: my own installed packs and the Official Cloud catalog, one at a time. */
function VaultStore({
  projectId,
  scopedId,
  projectName,
  onError,
}: {
  projectId: number | null;
  scopedId: number | null;
  projectName: string;
  onError(message: string): void;
}) {
  // While the catalog is closed, my own packs open first; once it is live, the catalog does.
  const [view, setView] = useState<VaultView | null>(null);
  const [live, setLive] = useState<boolean | null>(null);
  useEffect(() => {
    let on = true;
    void unwrap(api.catalog.status())
      .then((s) => on && setLive(s.live))
      .catch(() => on && setLive(false));
    return () => {
      on = false;
    };
  }, []);
  const shown: VaultView = view ?? (live ? 'cloud' : 'local');
  return (
    <div className="vault-store" data-testid="vault-store">
      <div className="vault-store-switch">
        <div className="segmented" role="group" aria-label="Which packs">
          <button
            type="button"
            aria-pressed={shown === 'cloud'}
            onClick={() => setView('cloud')}
            data-testid="vault-view-cloud"
          >
            Official Cloud
          </button>
          <button
            type="button"
            aria-pressed={shown === 'local'}
            onClick={() => setView('local')}
            data-testid="vault-view-local"
          >
            On this PC
          </button>
          <button
            type="button"
            aria-pressed={shown === 'library'}
            onClick={() => setView('library')}
            data-testid="vault-view-library"
          >
            Library
          </button>
        </div>
      </div>
      {shown === 'library' ? (
        <Suspense fallback={<p>Loading library...</p>}>
          <StudioLibrary />
        </Suspense>
      ) : shown === 'cloud' ? (
        <OfficialCloudPane
          projectId={projectId}
          scopedId={scopedId}
          projectName={projectName}
          onOpenLocal={() => setView('local')}
          onError={onError}
        />
      ) : (
        <ArtworkVaultPane projectId={projectId} scopedId={scopedId} onError={onError} />
      )}
    </div>
  );
}
