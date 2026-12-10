// Unified Assets area for Nightport: combines All project assets (across every project & Create
// Studio job), the local Asset Vault (installed packs + 3D turntable), and Create Studio (Tripo3D,
// Meshy, ElevenLabs, local ComfyUI) in one organized workspace.
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { CreateJobRecord, Project, ProjectAssetEntry } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { ArtworkVaultPane } from './ArtworkVaultPane';
import { CreateStudioPane } from './CreateStudioPane';
import { Icon } from './Icon';

export type AssetsTab = 'all' | 'vault' | 'create';

function fmtBytes(n: number): string {
  if (n >= 1_048_576) return `${(n / 1_048_576).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

export function AssetsHubPane({
  initialTab = 'all',
  onTabChange,
  onError,
}: {
  initialTab?: AssetsTab;
  onTabChange?(tab: AssetsTab): void;
  onError(message: string): void;
}) {
  const [tab, setTabState] = useState<AssetsTab>(initialTab);
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectAssets, setProjectAssets] = useState<ProjectAssetEntry[]>([]);
  const [jobs, setJobs] = useState<CreateJobRecord[]>([]);
  const [kindFilter, setKindFilter] = useState<'all' | '3d' | 'image' | 'audio'>('all');
  const [projectFilter, setProjectFilter] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    setTabState(initialTab);
  }, [initialTab]);

  const setTab = (next: AssetsTab) => {
    setTabState(next);
    onTabChange?.(next);
  };

  const loadAllAssets = useCallback(async () => {
    setLoading(true);
    try {
      const [projs, files, jobList] = await Promise.all([
        unwrap(api.projects.list()),
        unwrap(api.artworkVault.listProjectAssets()),
        unwrap(api.createStudio.listJobs({ limit: 80 })),
      ]);
      setProjects(projs);
      setProjectAssets(files);
      setJobs(jobList);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [onError]);

  useEffect(() => {
    if (tab === 'all') void loadAllAssets();
  }, [tab, loadAllAssets]);

  const filteredAssets = useMemo(() => {
    const q = query.trim().toLowerCase();
    return projectAssets.filter((a) => {
      if (kindFilter !== 'all' && a.kind !== kindFilter) return false;
      if (projectFilter !== 'all' && String(a.projectId) !== projectFilter) return false;
      if (
        q &&
        !a.name.toLowerCase().includes(q) &&
        !a.relPath.toLowerCase().includes(q) &&
        !a.projectName.toLowerCase().includes(q)
      )
        return false;
      return true;
    });
  }, [projectAssets, kindFilter, projectFilter, query]);

  const completedJobs = useMemo(
    () => jobs.filter((j) => j.status === 'completed' || j.status === 'running' || j.status === 'pending_approval'),
    [jobs],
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

  return (
    <section className="assets-hub" data-testid="assets-hub-pane">
      <header className="assets-hub-bar">
        <div className="segmented" role="tablist" aria-label="Assets sections">
          {(
            [
              ['all', 'All assets'],
              ['vault', 'Asset Vault'],
              ['create', 'Create Studio'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={tab === id ? 'on' : ''}
              onClick={() => setTab(id)}
              data-testid={`assets-tab-${id}`}
            >
              {label}
            </button>
          ))}
        </div>
        <span className="spacer" />
        {tab === 'all' && (
          <button type="button" className="secondary small" disabled={loading} onClick={() => void loadAllAssets()}>
            <Icon name="refresh" size={13} />
            {loading ? 'Scanning...' : 'Refresh'}
          </button>
        )}
      </header>

      <div className="assets-hub-body">
        {tab === 'all' && (
          <section className="settings">
            <div className="page assets-all-page" data-testid="assets-all-view">
              <div className="assets-head">
                <div>
                  <h1>All assets</h1>
                  <p className="page-intro">
                    Every 3D model, image, texture, and audio file inside your projects' <code>assets/</code> folders
                    and Create Studio runs, in one place.
                  </p>
                </div>
                <div className="assets-head-actions">
                  <button type="button" className="secondary" onClick={() => setTab('vault')}>
                    Open Vault
                  </button>
                  <button type="button" className="primary" onClick={() => setTab('create')}>
                    <Icon name="sparkle" size={14} />
                    Create asset
                  </button>
                </div>
              </div>

              <div className="assets-filters">
                <input
                  type="search"
                  className="text-input"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filter by file name, path, or project..."
                  aria-label="Filter project assets"
                  data-testid="assets-search"
                />
                <select
                  className="text-input"
                  value={projectFilter}
                  onChange={(e) => setProjectFilter(e.target.value)}
                  aria-label="Filter by project"
                >
                  <option value="all">All projects</option>
                  {projects.map((p) => (
                    <option key={p.id} value={String(p.id)}>
                      {p.name}
                    </option>
                  ))}
                </select>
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
              </div>

              {filteredAssets.length === 0 ? (
                <div className="set-card assets-empty">
                  <strong>No project assets found yet.</strong>
                  <p className="muted">
                    Stage packs from the Asset Vault, generate models or sound effects in Create Studio, or drop files
                    into any project's <code>assets/</code> folder.
                  </p>
                </div>
              ) : (
                <div className="assets-grid">
                  {filteredAssets.map((a) => (
                    <article key={a.id} className="asset-card">
                      <div className="asset-card-head">
                        <span className="badge">{a.kind.toUpperCase()}</span>
                        <span className="muted asset-card-source">{a.source}</span>
                      </div>
                      <strong className="asset-card-name" title={a.name}>
                        {a.name}
                      </strong>
                      <div className="muted asset-card-sub">
                        {a.projectName} · {fmtBytes(a.bytes)}
                      </div>
                      <div className="muted mono asset-card-path" title={a.relPath}>
                        {a.relPath}
                      </div>
                      <div className="asset-card-actions">
                        <button
                          type="button"
                          className="secondary small"
                          onClick={() => copyPath(a.id, a.absPath)}
                        >
                          <Icon name={copiedId === a.id ? 'check' : 'copy'} size={12} />
                          {copiedId === a.id ? 'Copied path' : 'Copy path'}
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              )}

              {completedJobs.length > 0 && (
                <div className="assets-jobs">
                  <h2>Recent Create Studio jobs</h2>
                  <ul className="assets-job-list">
                    {completedJobs.slice(0, 12).map((j) => (
                      <li key={j.id} className="assets-job-row">
                        <div>
                          <strong>{j.prompt.slice(0, 90)}</strong>
                          <small className="muted">
                            {j.provider} · {j.assetKind} · {j.status}
                            {j.outputPath ? ` · ${j.outputPath}` : ''}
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

        {tab === 'vault' && <ArtworkVaultPane onError={onError} />}
        {tab === 'create' && <CreateStudioPane onError={onError} />}
      </div>
    </section>
  );
}
