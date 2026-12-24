// The Assets area: Project Assets (the files in projects' assets/ folders and Create runs), Vault &
// Store (the Official Cloud catalog and my own installed packs, with the 3D turntable), and Create
// (Tripo3D, Meshy, ElevenLabs). Opened inside a project, every tab is scoped to it,
// with a pill to see all projects.
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { CreateJobRecord, Project, ProjectAssetEntry } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { ArtworkVaultPane, GlbPreviewCanvas } from './ArtworkVaultPane';
import { dataUrlBuffer, glbThumb } from './glbThumb';
import { isTexture } from '../assetsFilter';
import { kindOf, makerOf, stateOf } from '../createWords';
import { CreateStudioPane } from './CreateStudioPane';
import { OfficialCloudPane } from './OfficialCloudPane';
import { Icon, type IconName } from './Icon';
import { LoadFailed } from './LoadFailed';
import './studio.css';

export type AssetsTab = 'all' | 'vault' | 'create';

function fmtBytes(n: number): string {
  if (n >= 1_048_576) return `${(n / 1_048_576).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

const KIND: Record<ProjectAssetEntry['kind'], { label: string; icon: IconName }> = {
  '3d': { label: '3D', icon: 'city' },
  image: { label: 'Image', icon: 'image' },
  audio: { label: 'Audio', icon: 'mic' },
};

/** Pictures and sounds already read, so a card scrolled past and back doesn't read its file again. */
const mediaCache = new Map<string, string | null>();

/** A binary glTF model, the one 3D format drawn here. */
const isGlb = (a: { ext: string }) => a.ext.toLowerCase() === '.glb';

/** A project's model file, read from its assets folder on this PC (up to 24 MB). */
async function loadModel(a: ProjectAssetEntry): Promise<ArrayBuffer | null> {
  return dataUrlBuffer(await unwrap(api.artworkVault.projectMedia({ projectId: a.projectId, relPath: a.relPath })));
}

function useMedia(a: ProjectAssetEntry, want: boolean): string | null | undefined {
  const [url, setUrl] = useState<string | null | undefined>(() => mediaCache.get(a.id));
  useEffect(() => {
    if (!want || mediaCache.has(a.id)) {
      if (mediaCache.has(a.id)) setUrl(mediaCache.get(a.id));
      return;
    }
    let alive = true;
    void unwrap(api.artworkVault.projectMedia({ projectId: a.projectId, relPath: a.relPath }))
      .then((u) => {
        mediaCache.set(a.id, u);
        if (alive) setUrl(u);
      })
      .catch(() => {
        mediaCache.set(a.id, null);
        if (alive) setUrl(null);
      });
    return () => {
      alive = false;
    };
  }, [a.id, a.projectId, a.relPath, want]);
  return url;
}

/** One asset as a media card: its picture (on a checkerboard, so transparency shows), or its kind. */
function MediaCard({
  a,
  copied,
  onCopy,
  onPreview,
  showProject,
}: {
  a: ProjectAssetEntry;
  copied: boolean;
  onCopy(): void;
  onPreview(): void;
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
  const canPreview = a.kind !== '3d' || isGlb(a);
  const ext = a.ext.replace('.', '').toUpperCase();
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
  // The picture is the way in: a click opens it large (or in the 3D viewer). Name and size under it,
  // the path behind Copy path, as an asset store shows a card.
  return (
    <article ref={ref} className="asset-card media-card" data-testid={`asset-card-${a.id}`}>
      {canPreview ? (
        <button
          type="button"
          className={`${visualClass} media-open`}
          onClick={onPreview}
          aria-label={`Preview ${rec.name(a.name)}`}
          title="Preview"
          data-testid={`asset-preview-${a.id}`}
        >
          {visual}
        </button>
      ) : (
        <div className={visualClass} title="Only .glb models open in the 3D viewer here; others open in your 3D app">
          {visual}
        </div>
      )}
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
            {ext} {k.label === '3D' ? 'model' : k.label.toLowerCase()} ·{' '}
            <span className="media-size">{fmtBytes(a.bytes)}</span>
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

/** A picture large, or a sound playing, over the page. Esc or the button closes it. */
function MediaPreview({ a, onClose }: { a: ProjectAssetEntry; onClose(): void }) {
  const rec = useRedactor();
  const glb = isGlb(a);
  const url = useMedia(a, !glb);
  const [broken, setBroken] = useState(false);
  const load = useCallback(() => loadModel(a), [a]);
  const close = useRef<HTMLButtonElement>(null);
  const closeNow = useRef(onClose);
  closeNow.current = onClose;
  useEffect(() => {
    close.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeNow.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <div className="media-preview-scrim" onClick={onClose}>
      <div
        className="media-preview"
        role="dialog"
        aria-modal="true"
        aria-label={`Preview of ${rec.name(a.name)}`}
        onClick={(e) => e.stopPropagation()}
        data-testid="asset-preview"
      >
        <div className="media-preview-head">
          <strong>{rec.name(a.name)}</strong>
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
    </div>
  );
}

const TABS: readonly (readonly [AssetsTab, string])[] = [
  ['all', 'Project Assets'],
  ['vault', 'Vault & Store'],
  ['create', 'Create'],
];

/** Which projects a tab shows: only the open one, or every project. */
export type AssetsScope = 'project' | 'all';

export function AssetsHubPane({
  initialTab = 'all',
  projectId = null,
  onTabChange,
  onError,
}: {
  initialTab?: AssetsTab;
  /** The project open in the shell; every tab starts scoped to it. Null: no project open. */
  projectId?: number | null;
  onTabChange?(tab: AssetsTab): void;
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
  const [kindFilter, setKindFilter] = useState<'all' | '3d' | 'image' | 'audio'>('all');
  // Textures and generated skin sets (flat colour squares mostly) are hidden by default, so the grid
  // shows the models, art and sounds; one click shows them again.
  const [hideTextures, setHideTextures] = useState(true);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState<ProjectAssetEntry | null>(null);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    setTabState(initialTab);
  }, [initialTab]);

  // Opening another project (or none) starts over in its scope.
  useEffect(() => {
    setScope(projectId != null ? 'project' : 'all');
  }, [projectId]);

  /** Scoped to the open project: every tab shows and targets it alone. */
  const scopedId = projectId != null && scope === 'project' ? projectId : null;

  const setTab = (next: AssetsTab) => {
    setTabState(next);
    onTabChange?.(next);
  };

  const loadAllAssets = useCallback(async () => {
    setLoading(true);
    try {
      const [projs, files, jobList] = await Promise.all([
        unwrap(api.projects.list()),
        unwrap(api.artworkVault.listProjectAssets(scopedId != null ? { projectId: scopedId } : undefined)),
        unwrap(api.createStudio.listJobs({ limit: 80 })),
      ]);
      setProjects(projs);
      setProjectAssets(files);
      setJobs(jobList);
      setLoaded('yes');
    } catch (e) {
      setLoaded((cur) => (cur === 'yes' ? cur : 'failed'));
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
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

  const filteredAssets = useMemo(() => {
    const q = query.trim().toLowerCase();
    return projectAssets.filter((a) => {
      if (scopedId != null && a.projectId !== scopedId) return false;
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
  }, [projectAssets, kindFilter, query, hideTextures, scopedId]);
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
            </button>
          ))}
        </div>
        <span className="spacer" />
        {projectId != null && (
          <div className="segmented assets-scope" role="group" aria-label="Which projects" data-testid="assets-scope">
            <button
              type="button"
              aria-pressed={scope === 'project'}
              onClick={() => setScope('project')}
              title={`Only ${openName}`}
              data-testid="assets-scope-project"
            >
              This project
            </button>
            <button
              type="button"
              aria-pressed={scope === 'all'}
              onClick={() => setScope('all')}
              data-testid="assets-scope-all"
            >
              All projects
            </button>
          </div>
        )}
        {tab === 'all' && (
          <button type="button" className="secondary small" disabled={loading} onClick={() => void loadAllAssets()}>
            <Icon name="refresh" size={13} />
            {loading ? 'Scanning...' : 'Refresh'}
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
              {scopedId != null && (
                <div className="assets-head">
                  <div>
                    <h1>Assets in {openName}</h1>
                    <p className="page-intro">
                      The 3D models, images, textures and sounds in this project&apos;s <code>assets/</code> folder, and
                      its Create runs.
                    </p>
                  </div>
                </div>
              )}

              <div className="assets-filters">
                <input
                  type="search"
                  className="text-input"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={
                    scopedId != null ? 'Filter by file name or path...' : 'Filter by file name, path, or project...'
                  }
                  aria-label="Filter project assets"
                  data-testid="assets-search"
                />
                <div className="segmented" role="group" aria-label="Asset type">
                  {(
                    [
                      ['all', 'All'],
                      ['3d', '3D'],
                      ['image', 'Images'],
                      ['audio', 'Audio'],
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
                      }}
                      data-testid="assets-clear-filters"
                    >
                      Clear filters
                    </button>
                  </div>
                </div>
              ) : filteredAssets.length === 0 ? (
                <div className="set-card assets-empty" data-testid="assets-empty">
                  <strong>{scopedId != null ? `No assets in ${openName} yet.` : 'No project assets yet'}</strong>
                  <p className="muted">
                    Generated models, images, textures, and sounds in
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
                      Create asset
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => setTab('vault')}
                      data-testid="assets-empty-vault"
                    >
                      Browse Vault &amp; Store
                    </button>
                  </div>
                </div>
              ) : (
                <div className="assets-grid media-grid">
                  {filteredAssets.map((a) => (
                    <MediaCard
                      key={a.id}
                      a={a}
                      copied={copiedId === a.id}
                      onCopy={() => copyPath(a.id, a.absPath)}
                      onPreview={() => setPreviewing(a)}
                      showProject={scopedId == null}
                    />
                  ))}
                </div>
              )}

              {completedJobs.length > 0 && (
                <div className="assets-jobs">
                  <h2>Recent Create runs</h2>
                  <ul className="assets-job-list">
                    {completedJobs.slice(0, 12).map((j) => (
                      <li key={j.id} className="assets-job-row">
                        <div>
                          <strong>{j.prompt.slice(0, 90)}</strong>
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
        {tab === 'create' && <CreateStudioPane projectId={projectId} scopedId={scopedId} onError={onError} />}
      </div>
    </section>
  );
}

type VaultView = 'cloud' | 'local';

/** Vault & Store: the Official Cloud catalog and my own installed packs, one at a time. */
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
        <div className="segmented" role="group" aria-label="Vault & Store view">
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
            My Local Packs
          </button>
        </div>
      </div>
      {shown === 'cloud' ? (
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
