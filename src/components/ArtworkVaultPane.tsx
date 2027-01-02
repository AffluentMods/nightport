// Local Asset Vault browser: installs verified asset pack ZIP files, filters 3D models,
// PBR materials, and CC0 audio, previews GLB meshes in a Three.js turntable, and stages into projects.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type {
  ArtworkAssetRecord,
  ArtworkPackRecord,
  AssetTier,
  Project,
  VaultFacets,
} from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { has3d } from '../has3d';
import { useRedactor } from '../recording';
import { confirmDialog } from './ConfirmDialog';
import { Icon } from './Icon';
import { LoadFailed } from './LoadFailed';
import { SettingsGroup } from './SettingsKit';
import { Select } from './Select';

const TIER_LABELS: Record<AssetTier, string> = {
  low_poly: 'Low detail (up to 2,000)',
  mid_poly: 'Medium detail (up to 6,000)',
  high_poly: 'High detail (up to 18,000)',
  rigged_character: 'Rigged character',
  pbr_material: 'Material',
  audio: 'Audio',
};

function InspectDialog({ label, onClose, children }: { label: string; onClose(): void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement | null>(null);
  useLayoutEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => {
      if (d?.open) d.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="modal-dialog vault-dialog"
      aria-label={label}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      data-testid="vault-preview-dialog"
    >
      <div className="modal-card vault-modal">{children}</div>
    </dialog>
  );
}

/**
 * A .glb model to turn and zoom: a vault asset by id, or (with `load`) any model's bytes, such as a
 * project's own file from All assets. Shows its triangles, size and materials once it is in.
 */
/** "12,480 triangles · 1.20 x 2.00 x 0.80 · 3 materials": what's in a loaded model. */
export function modelStats(root: THREE.Object3D, size: THREE.Vector3): string {
  let triangles = 0;
  const materials = new Set<string>();
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const g = mesh.geometry;
    triangles += g.index ? g.index.count / 3 : (g.attributes.position?.count ?? 0) / 3;
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) materials.add(m.uuid);
  });
  const dims = `${size.x.toFixed(2)} x ${size.y.toFixed(2)} x ${size.z.toFixed(2)}`;
  const tris = Math.round(triangles);
  return `${tris.toLocaleString('en-US')} triangle${tris === 1 ? '' : 's'} · ${dims} · ${materials.size} material${materials.size === 1 ? '' : 's'}`;
}

export function GlbPreviewCanvas({ assetId, load }: { assetId: string; load?: () => Promise<ArrayBuffer | null> }) {
  const [stats, setStats] = useState<string | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [wireframe, setWireframe] = useState(false);
  const [spin, setSpin] = useState(true);
  const spinRef = useRef(true);
  const wireRef = useRef(false);
  const groupRef = useRef<THREE.Object3D | null>(null);

  useEffect(() => {
    spinRef.current = spin;
  }, [spin]);

  useEffect(() => {
    wireRef.current = wireframe;
    const g = groupRef.current;
    if (!g) return;
    g.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          if ('wireframe' in m) (m as THREE.MeshStandardMaterial).wireframe = wireframe;
        }
      }
    });
  }, [wireframe]);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    let disposed = false;
    let rafId = 0;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#14171d');

    const width = el.clientWidth || 480;
    const height = el.clientHeight || 340;
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.05, 500);
    camera.position.set(2.4, 1.9, 3.2);
    camera.lookAt(0, 0.6, 0);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch (e) {
      if (has3d()) throw e;
      setStatus('error');
      setErrorMsg('A preview needs 3D graphics (WebGL), and this computer has none that Nightport can use.');
      return;
    }
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    el.innerHTML = '';
    el.appendChild(renderer.domElement);

    // 3-point studio lighting + floor grid
    scene.add(new THREE.AmbientLight(0xffffff, 0.85));
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.35);
    keyLight.position.set(4, 7, 5);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x88b4ff, 0.55);
    rimLight.position.set(-4, 3, -4);
    scene.add(rimLight);
    const grid = new THREE.GridHelper(10, 20, 0x3b4454, 0x252b36);
    scene.add(grid);

    const pivot = new THREE.Group();
    scene.add(pivot);
    groupRef.current = pivot;

    // Drag to turn, scroll to zoom.
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0.6, 0);
    controls.enableDamping = true;
    controls.minDistance = 1;
    controls.maxDistance = 12;

    const getBuffer =
      load ??
      (async () => {
        const res = await unwrap(api.artworkVault.modelData({ assetId }));
        if (!res || res.format !== 'glb') return null;
        return Uint8Array.from(atob(res.base64), (c) => c.charCodeAt(0)).buffer;
      });
    void getBuffer()
      .then((buffer) => {
        if (disposed) return;
        if (!buffer) {
          setStatus('error');
          setErrorMsg('Interactive 3D preview is available for .glb models up to 24 MB.');
          return;
        }
        const loader = new GLTFLoader();
        loader.parse(
          buffer,
          '',
          (gltf) => {
            if (disposed) return;
            const root = gltf.scene;
            const box = new THREE.Box3().setFromObject(root);
            const size = box.getSize(new THREE.Vector3());
            setStats(modelStats(root, size));
            const center = box.getCenter(new THREE.Vector3());
            const maxDim = Math.max(size.x, size.y, size.z, 0.001);
            const scale = 2.0 / maxDim;
            root.scale.setScalar(scale);
            root.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
            root.traverse((obj) => {
              if ((obj as THREE.Mesh).isMesh) {
                const mesh = obj as THREE.Mesh;
                const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
                for (const m of mats) {
                  if ('wireframe' in m) (m as THREE.MeshStandardMaterial).wireframe = wireRef.current;
                }
              }
            });
            pivot.add(root);
            setStatus('ready');
          },
          (err) => {
            if (disposed) return;
            setStatus('error');
            setErrorMsg(err instanceof Error ? err.message : 'Failed to parse GLB geometry.');
          },
        );
      })
      .catch((e: unknown) => {
        if (disposed) return;
        setStatus('error');
        setErrorMsg(e instanceof Error ? e.message : String(e));
      });

    const tick = () => {
      if (disposed) return;
      if (spinRef.current) pivot.rotation.y += 0.01;
      controls.update();
      renderer.render(scene, camera);
      rafId = requestAnimationFrame(tick);
    };
    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      controls.dispose();
      renderer.dispose();
    };
  }, [assetId, load]);

  return (
    <div className="vault-canvas-wrap">
      <div ref={hostRef} className="vault-canvas-host" />
      <div className="vault-canvas-bar">
        <span className="muted">
          {status === 'loading'
            ? 'Loading 3D model...'
            : status === 'error'
              ? errorMsg
              : (stats ?? 'Drag to turn, scroll to zoom')}
        </span>
        <div className="vault-canvas-actions">
          <button type="button" className="secondary small" onClick={() => setSpin((v) => !v)}>
            {spin ? 'Pause rotation' : 'Resume rotation'}
          </button>
          <button type="button" className="secondary small" onClick={() => setWireframe((v) => !v)}>
            {wireframe ? 'Shaded view' : 'Wireframe view'}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * My Local Packs: installed packs and their assets. `projectId` is the project open in the shell:
 * "Copy to" starts on it (never on whichever project sorts first); `scopedId` set means only that
 * project is offered.
 */
export function ArtworkVaultPane({
  projectId = null,
  scopedId = null,
  onError,
}: {
  projectId?: number | null;
  scopedId?: number | null;
  onError(message: string): void;
}) {
  const rec = useRedactor();
  const [packs, setPacks] = useState<ArtworkPackRecord[]>([]);
  const [facets, setFacets] = useState<VaultFacets>({
    totalAssets: 0,
    packCount: 0,
    categories: [],
    styles: [],
    tiers: [],
  });
  /** null until they were read once, so nothing says "none" before that. */
  const [assets, setAssets] = useState<ArtworkAssetRecord[] | null>(null);
  const [failed, setFailed] = useState(false);
  /** Pictures asked for already, so each is read once. */
  const asked = useRef(new Set<string>());
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [projects, setProjects] = useState<Project[]>([]);
  const [targetProjectId, setTargetProjectId] = useState<string>(projectId != null ? String(projectId) : '');

  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [style, setStyle] = useState('');
  const [tier, setTier] = useState<AssetTier | ''>('');
  const [dragging, setDragging] = useState(false);
  const [riggedOnly, setRiggedOnly] = useState(false);
  const [maxTriangles, setMaxTriangles] = useState(20_000);
  /** Only this pack's files ('' for all of them). */
  const [packId, setPackId] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [inspectAsset, setInspectAsset] = useState<ArtworkAssetRecord | null>(null);
  /** What happened in the preview, said inside it: the page behind is covered. */
  const [inspectSaid, setInspectSaid] = useState<{ text: string; bad: boolean } | null>(null);

  const fail = useCallback((e: unknown) => onError(e instanceof Error ? e.message : String(e)), [onError]);

  const refreshMeta = useCallback(async () => {
    try {
      const [p, f, projs] = await Promise.all([
        unwrap(api.artworkVault.listPacks()),
        unwrap(api.artworkVault.facets()),
        unwrap(api.projects.list()),
      ]);
      setPacks(p);
      setFacets(f);
      setProjects(projs);
    } catch (e) {
      setFailed(true);
      fail(e);
    }
  }, [fail]);

  const refreshAssets = useCallback(async () => {
    try {
      const list = await unwrap(
        api.artworkVault.search({
          query: query.trim() || undefined,
          packId: packId || undefined,
          category: category || undefined,
          style: style || undefined,
          tier: tier || undefined,
          riggedOnly: riggedOnly || undefined,
          maxTriangles: maxTriangles < 20_000 ? maxTriangles : undefined,
          limit: 120,
        }),
      );
      setAssets(list);
    } catch (e) {
      setFailed(true);
      fail(e);
    }
  }, [query, packId, category, style, tier, riggedOnly, maxTriangles, fail]);

  useEffect(() => {
    void refreshMeta();
  }, [refreshMeta]);

  useEffect(() => {
    setTargetProjectId(projectId != null ? String(projectId) : '');
  }, [projectId]);

  const copyTargets = scopedId != null ? projects.filter((p) => p.id === scopedId) : projects;

  useEffect(() => {
    void refreshAssets();
  }, [refreshAssets]);

  useEffect(() => {
    for (const a of assets ?? []) {
      if (!a.thumbRelPath || asked.current.has(a.id)) continue;
      asked.current.add(a.id);
      void unwrap(api.artworkVault.thumbnail({ assetId: a.id }))
        .then((dataUrl) => dataUrl && setThumbs((prev) => ({ ...prev, [a.id]: dataUrl })))
        // Not kept as asked, so the next look at the list tries it again.
        .catch(() => asked.current.delete(a.id));
    }
  }, [assets]);

  /** Installs a pack: the one dropped on the vault, or one picked from the file dialog. */
  async function handleInstallPack(dropped?: string) {
    setBusy(true);
    setNotice(null);
    try {
      const zipPath = dropped ?? (await unwrap(api.artworkVault.pickPack()));
      if (!zipPath) return;
      const installed = await unwrap(api.artworkVault.installPack({ zipPath }));
      setNotice(`Installed "${installed.name}" (${installed.assetCount} verified assets).`);
      await Promise.all([refreshMeta(), refreshAssets()]);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  async function handleRemovePack(pack: ArtworkPackRecord) {
    const ok = await confirmDialog({
      title: `Remove "${pack.name}"?`,
      body: `Its ${pack.assetCount === 1 ? 'one asset is' : `${pack.assetCount} assets are`} deleted from Nightport. Copies already in your projects stay.`,
      confirm: 'Remove pack',
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await unwrap(api.artworkVault.removePack({ packId: pack.id }));
      setNotice(`Removed "${pack.name}".`);
      setPackId((id) => (id === pack.id ? '' : id));
      await Promise.all([refreshMeta(), refreshAssets()]);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  async function handleStageAsset(asset: ArtworkAssetRecord, inPreview = false) {
    const say = (text: string, bad: boolean) =>
      inPreview ? setInspectSaid({ text, bad }) : bad ? onError(text) : setNotice(text);
    if (!targetProjectId) {
      say(
        projects.length === 0
          ? 'Add a project folder first so Nightport knows where to copy this asset.'
          : 'Choose the project to copy it to first.',
        true,
      );
      return;
    }
    setBusy(true);
    try {
      const res = await unwrap(api.artworkVault.stageToGame({ assetId: asset.id, gameId: targetProjectId }));
      say(`Copied "${asset.name}" to ${res.destPath} and updated assets/provenance.md.`, false);
    } catch (e) {
      say(e instanceof Error ? e.message : String(e), true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="assets-page-wrap" data-testid="artwork-vault-pane">
      <div className="assets-page vault-page">
        <div className="assets-head">
          <div>
            <h2>Packs on this computer</h2>
            <p className="page-intro">
              Install a pack of models, materials or sounds once, then copy what you need into any project. Each copy
              brings its licence line along.
            </p>
          </div>
          <div className="assets-head-actions">
            <Select
              className="text-input vault-copy-select"
              value={targetProjectId}
              onChange={(e) => setTargetProjectId(e.target.value)}
              aria-label="Target project"
              data-testid="vault-copy-target"
            >
              {projects.length === 0 ? (
                <option value="">No projects yet</option>
              ) : (
                <>
                  {scopedId == null && <option value="">Copy to: choose a project</option>}
                  {copyTargets.map((p) => (
                    <option key={p.id} value={String(p.id)}>
                      Copy to: {rec.name(p.name)}
                    </option>
                  ))}
                </>
              )}
            </Select>
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => void handleInstallPack()}
              data-testid="install-rblxpack-btn"
            >
              <Icon name="plus" size={14} />
              Install pack from file
            </button>
          </div>
        </div>

        {notice && <div className="set-card vault-notice">{rec.text(notice)}</div>}

        {packs.length > 0 && (
          <SettingsGroup title={packs.length === 1 ? 'One pack installed' : `${packs.length} packs installed`}>
            <ul className="vault-pack-list" data-testid="vault-packs">
              {packs.map((p) => (
                <li key={p.id} className="vault-pack-row">
                  <div>
                    <strong>{p.name}</strong>
                    <div className="muted vault-meta-line" title={`Version ${p.version}, SHA-256 ${p.sha256}`}>
                      {p.assetCount === 1 ? 'One asset' : `${p.assetCount} assets`} · {p.license} · by {p.author}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="secondary small"
                    aria-pressed={packId === p.id}
                    onClick={() => setPackId((id) => (id === p.id ? '' : p.id))}
                    data-testid={`vault-browse-${p.id}`}
                  >
                    {packId === p.id ? 'Show every pack' : 'Browse'}
                  </button>
                  <button
                    type="button"
                    className="ghost small"
                    disabled={busy}
                    onClick={() => void handleRemovePack(p)}
                    aria-label={`Remove ${p.name}`}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          </SettingsGroup>
        )}

        {facets.totalAssets > 0 && (
          <>
            <div className="vault-filter-grid">
              <input
                type="search"
                className="text-input"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search models, tags, props..."
                aria-label="Search asset vault"
                data-testid="vault-search-input"
              />
              <Select
                className="text-input"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                aria-label="Filter by category"
              >
                <option value="">All categories</option>
                {facets.categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
              <Select
                className="text-input"
                value={style}
                onChange={(e) => setStyle(e.target.value)}
                aria-label="Filter by style"
              >
                <option value="">All styles</option>
                {facets.styles.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </Select>
              <Select
                className="text-input"
                value={tier}
                onChange={(e) => setTier(e.target.value as AssetTier | '')}
                aria-label="Filter by detail tier"
              >
                <option value="">All tiers</option>
                {(Object.keys(TIER_LABELS) as AssetTier[]).map((t) => (
                  <option key={t} value={t}>
                    {TIER_LABELS[t]}
                  </option>
                ))}
              </Select>
            </div>

            <div className="vault-subfilters">
              <div className="vault-subfilters-left">
                <label className="vault-check">
                  <input type="checkbox" checked={riggedOnly} onChange={(e) => setRiggedOnly(e.target.checked)} />
                  Rigged characters only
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
              <span className="muted">
                Showing {assets?.length ?? 0} of {facets.totalAssets} local assets
              </span>
            </div>
          </>
        )}

        {assets === null ? (
          failed ? (
            <LoadFailed
              what="your packs"
              onRetry={() => {
                setFailed(false);
                void Promise.all([refreshMeta(), refreshAssets()]);
              }}
            />
          ) : null
        ) : assets.length === 0 ? (
          <div
            className={`set-card vault-empty${facets.totalAssets === 0 ? ' vault-dropzone' : ''}${dragging ? ' dragging' : ''}`}
            data-testid="vault-dropzone"
            onDragOver={(e) => {
              if (facets.totalAssets !== 0 || !e.dataTransfer.types.includes('Files')) return;
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              if (facets.totalAssets !== 0) return;
              e.preventDefault();
              setDragging(false);
              const file = [...e.dataTransfer.files].find((f) => f.name.toLowerCase().endsWith('.zip'));
              if (!file) {
                setNotice('Drop a .zip asset pack here.');
                return;
              }
              void handleInstallPack(api.files.pathForFile(file));
            }}
          >
            <strong>{facets.totalAssets === 0 ? 'No local packs yet' : 'No assets match those filters'}</strong>
            <p className="muted">
              {facets.totalAssets === 0
                ? 'Drop a verified .zip asset pack here, or pick one from your computer, to browse, inspect in 3D, and copy assets into any project.'
                : 'Clear a filter or raise the triangle limit to see more models.'}
            </p>
            {facets.totalAssets === 0 && (
              <div>
                <button type="button" className="primary" onClick={() => void handleInstallPack()}>
                  Install pack from file
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="vault-grid">
            {assets.map((a) => (
              <article key={a.id} className="vault-card" data-testid={`vault-asset-${a.id}`}>
                <div className="vault-thumb">
                  {thumbs[a.id] ? (
                    <img src={thumbs[a.id]} alt={a.name} />
                  ) : (
                    <span className="muted mono">.{a.format}</span>
                  )}
                  <span className="badge vault-tri-badge">{a.triangles.toLocaleString()} triangles</span>
                </div>
                <div className="vault-card-body">
                  <strong className="asset-card-name" title={a.name}>
                    {a.name}
                  </strong>
                  <div className="muted vault-meta-line">
                    {a.category} · {a.style} · {a.license}
                  </div>
                  <div className="muted mono vault-meta-line">
                    {a.studBounds.x.toFixed(1)} x {a.studBounds.y.toFixed(1)} x {a.studBounds.z.toFixed(1)} units
                    {a.rigged ? ' · Rigged' : ''}
                  </div>
                  <div className="vault-card-actions">
                    {a.format === 'glb' && (
                      <button
                        type="button"
                        className="secondary small"
                        onClick={() => {
                          setInspectSaid(null);
                          setInspectAsset(a);
                        }}
                      >
                        Inspect 3D
                      </button>
                    )}
                    <button
                      type="button"
                      className="primary small"
                      disabled={busy || !targetProjectId}
                      onClick={() => void handleStageAsset(a)}
                    >
                      Copy to project
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}

        {inspectAsset && (
          <InspectDialog label={`Inspect ${inspectAsset.name}`} onClose={() => setInspectAsset(null)}>
            <header className="modal-head">
              <div>
                <h2>{inspectAsset.name}</h2>
                <p className="muted">
                  {inspectAsset.triangles.toLocaleString()} triangles · {inspectAsset.materialCount}{' '}
                  {inspectAsset.materialCount === 1 ? 'material' : 'materials'} · {inspectAsset.license}
                </p>
              </div>
              <button type="button" className="secondary small" onClick={() => setInspectAsset(null)}>
                Close preview
              </button>
            </header>
            <GlbPreviewCanvas assetId={inspectAsset.id} />
            {(inspectSaid || !targetProjectId) && (
              <p
                className={inspectSaid?.bad ? 'pub-error' : 'muted'}
                role={inspectSaid?.bad ? 'alert' : 'status'}
                data-testid="vault-preview-said"
              >
                {inspectSaid
                  ? rec.text(inspectSaid.text)
                  : 'To copy it, close this and choose a project at the top of the page.'}
              </p>
            )}
            <div className="vault-modal-foot">
              <details className="vault-file-details">
                <summary>File details</summary>
                <div className="muted mono">
                  SHA-256: {inspectAsset.sha256.slice(0, 20)}... · Format: {inspectAsset.format.toUpperCase()}
                </div>
              </details>
              <button
                type="button"
                className="primary small"
                disabled={busy || !targetProjectId}
                onClick={() => void handleStageAsset(inspectAsset, true)}
              >
                Copy to selected project
              </button>
            </div>
          </InspectDialog>
        )}
      </div>
    </section>
  );
}
