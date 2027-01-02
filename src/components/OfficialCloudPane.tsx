// Official Cloud: Affluent Labs' hosted catalog of models and sounds (electron/assets/catalog.ts).
// It is not open yet: until the service is live this says so plainly and shows nothing else, no
// counts, prices or sample items. Once live: search by text, style, triangles and rigging, the
// state of the pass from the account, and "Add to <project>" that downloads a checked file into the
// project's assets/ folder with its licence logged.
import { useCallback, useEffect, useState } from 'react';
import type { CatalogFormat, CatalogItem } from '../../electron/assets/catalog';
import type { Project } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { Icon } from './Icon';
import { Select } from './Select';

interface Status {
  live: boolean;
  signedIn: boolean;
  pass: boolean | null;
}

export function OfficialCloudPane({
  projectId,
  scopedId,
  projectName,
  onOpenLocal,
  onError,
}: {
  projectId: number | null;
  scopedId: number | null;
  projectName: string;
  onOpenLocal(): void;
  onError(message: string): void;
}) {
  const rec = useRedactor();
  const [status, setStatus] = useState<Status | null>(null);
  const [items, setItems] = useState<CatalogItem[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [target, setTarget] = useState<string>(projectId != null ? String(projectId) : '');
  const [query, setQuery] = useState('');
  const [style, setStyle] = useState('');
  const [kind, setKind] = useState<'' | '3d' | 'audio'>('');
  const [maxTriangles, setMaxTriangles] = useState(20_000);
  const [riggedOnly, setRiggedOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const fail = useCallback((e: unknown) => onError(e instanceof Error ? e.message : String(e)), [onError]);

  useEffect(() => {
    let on = true;
    void unwrap(api.catalog.status())
      .then((s) => on && setStatus(s))
      .catch(() => on && setStatus({ live: false, signedIn: false, pass: null }));
    return () => {
      on = false;
    };
  }, []);

  useEffect(() => {
    setTarget(projectId != null ? String(projectId) : '');
  }, [projectId]);

  const live = status?.live === true;

  useEffect(() => {
    if (!live) return;
    void unwrap(api.projects.list())
      .then(setProjects)
      .catch(() => undefined);
  }, [live]);

  const search = useCallback(async () => {
    if (!live || !status?.signedIn) return;
    try {
      setItems(
        await unwrap(
          api.catalog.search({
            query: query.trim() || undefined,
            style: style.trim() || undefined,
            kind: kind || undefined,
            maxTriangles: maxTriangles < 20_000 ? maxTriangles : undefined,
            riggedOnly: riggedOnly || undefined,
          }),
        ),
      );
    } catch (e) {
      fail(e);
    }
  }, [live, status?.signedIn, query, style, kind, maxTriangles, riggedOnly, fail]);

  useEffect(() => {
    void search();
  }, [search]);

  async function add(item: CatalogItem, format: CatalogFormat) {
    const pid = scopedId ?? (target ? Number(target) : null);
    if (pid == null) {
      onError('Choose the project to add it to first.');
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const r = await unwrap(api.catalog.add({ itemId: item.id, format, projectId: pid }));
      setNotice(`Added "${item.name}" as ${r.destRelPath}, with its licence in assets/provenance.md.`);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  if (status === null) return <p className="muted vault-cloud-loading">Checking the Official Cloud</p>;

  if (!live) {
    return (
      <section className="settings" data-testid="official-cloud-pane">
        <div className="page vault-page">
          <div className="set-card vault-cloud-closed" data-testid="official-cloud-closed">
            <Icon name="city" size={28} />
            <div>
              <strong>The Official Cloud isn&apos;t open yet</strong>
              <p className="muted">
                This is where Affluent Labs&apos; own catalog of models and sounds will be, to search and add straight
                into {projectId != null ? projectName : 'a project'}. There is nothing in it to browse yet. Your own
                asset packs are under On this computer.
              </p>
              <button type="button" className="secondary small" onClick={onOpenLocal}>
                Open packs on this computer
              </button>
            </div>
          </div>
        </div>
      </section>
    );
  }

  const targetName =
    scopedId != null
      ? projectName
      : target
        ? rec.name(projects.find((p) => String(p.id) === target)?.name ?? 'project')
        : null;

  return (
    <section className="settings" data-testid="official-cloud-pane">
      <div className="page vault-page">
        <div className="assets-head">
          <div>
            <h2>Official Cloud</h2>
            <p className="page-intro">
              Affluent Labs&apos; catalog of models and sounds. Added files go into the project&apos;s{' '}
              <code>assets/</code> folder with their licence recorded.
            </p>
          </div>
          {status.signedIn && status.pass !== null && (
            <span className={`badge vault-pass ${status.pass ? 'on' : ''}`} data-testid="vault-pass-badge">
              {status.pass ? 'Pass active' : 'Get a pass'}
            </span>
          )}
        </div>

        {!status.signedIn ? (
          <div className="set-card vault-cloud-closed">
            <div>
              <strong>Sign in to use the Official Cloud</strong>
              <p className="muted">It goes through your Nightport account. Sign in from Settings, Your phone.</p>
            </div>
          </div>
        ) : (
          <>
            {notice && <div className="set-card vault-notice">{rec.text(notice)}</div>}
            <div className="vault-filter-grid">
              <input
                type="search"
                className="text-input"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search the catalog..."
                aria-label="Search the Official Cloud"
              />
              <input
                className="text-input"
                value={style}
                onChange={(e) => setStyle(e.target.value)}
                placeholder="Style, e.g. low poly"
                aria-label="Style"
              />
              <Select
                className="text-input"
                value={kind}
                onChange={(e) => setKind(e.target.value as typeof kind)}
                aria-label="Kind"
              >
                <option value="">Models and sounds</option>
                <option value="3d">Models</option>
                <option value="audio">Sounds</option>
              </Select>
              {scopedId == null && (
                <Select
                  className="text-input"
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                  aria-label="Add to project"
                >
                  <option value="">Choose a project</option>
                  {projects.map((p) => (
                    <option key={p.id} value={String(p.id)}>
                      Add to: {rec.name(p.name)}
                    </option>
                  ))}
                </Select>
              )}
            </div>
            <div className="vault-subfilters">
              <div className="vault-subfilters-left">
                <label className="vault-check">
                  <input type="checkbox" checked={riggedOnly} onChange={(e) => setRiggedOnly(e.target.checked)} />
                  Rigged only
                </label>
                <label className="vault-range">
                  <span>Max triangles: {maxTriangles.toLocaleString()}</span>
                  <input
                    type="range"
                    min={500}
                    max={20000}
                    step={500}
                    value={maxTriangles}
                    onChange={(e) => setMaxTriangles(Number(e.target.value))}
                  />
                </label>
              </div>
            </div>
            {items.length === 0 ? (
              <div className="set-card vault-empty muted">Nothing matches that search.</div>
            ) : (
              <div className="vault-grid">
                {items.map((it) => (
                  <article key={it.id} className="vault-card" data-testid={`cloud-item-${it.id}`}>
                    <div className="vault-thumb">
                      <span className="muted mono">{it.kind === '3d' ? 'Model' : 'Sound'}</span>
                      {it.kind === '3d' && (
                        <span className="badge vault-tri-badge">{it.triangles.toLocaleString()} triangles</span>
                      )}
                    </div>
                    <div className="vault-card-body">
                      <strong className="asset-card-name" title={it.name}>
                        {it.name}
                      </strong>
                      <div className="muted vault-meta-line">
                        {[it.style, it.rigged ? 'Rigged' : '', it.license].filter(Boolean).join(' · ')}
                      </div>
                      <div className="vault-card-actions">
                        {it.files.map((f) => (
                          <button
                            key={f.format}
                            type="button"
                            className="primary small"
                            disabled={busy || !targetName || status.pass === false}
                            title={status.pass === false ? 'Needs a pass' : undefined}
                            onClick={() => void add(it, f.format)}
                          >
                            {targetName ? `Add to ${targetName}` : 'Add'} (.{f.format})
                          </button>
                        ))}
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
