// Local Asset Vault browser: installs verified asset pack ZIP files, filters 3D models,
// PBR materials, and CC0 audio, previews GLB meshes in a Three.js turntable, and stages into projects.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type {
  ArtworkAssetRecord,
  ArtworkPackRecord,
  AssetTier,
  Project,
  VaultFacets,
} from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { Icon } from './Icon';
import { SettingsGroup } from './SettingsKit';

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

function GlbPreviewCanvas({ assetId }: { assetId: string }) {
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

    const renderer = new THREE.WebGLRenderer({ antialias: true });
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

    void unwrap(api.artworkVault.modelData({ assetId }))
      .then((res) => {
        if (disposed) return;
        if (!res || res.format !== 'glb') {
          setStatus('error');
          setErrorMsg('Interactive 3D preview is available for .glb models.');
          return;
        }
        const raw = Uint8Array.from(atob(res.base64), (c) => c.charCodeAt(0));
        const loader = new GLTFLoader();
        loader.parse(
          raw.buffer,
          '',
          (gltf) => {
            if (disposed) return;
            const root = gltf.scene;
            const box = new THREE.Box3().setFromObject(root);
            const size = box.getSize(new THREE.Vector3());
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
      renderer.render(scene, camera);
      rafId = requestAnimationFrame(tick);
    };
    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      renderer.dispose();
    };
  }, [assetId]);

  return (
    <div className="vault-canvas-wrap">
      <div ref={hostRef} className="vault-canvas-host" />
      <div className="vault-canvas-bar">
        <span className="muted">
          {status === 'loading' ? 'Loading 3D model...' : status === 'error' ? errorMsg : 'Floor grid active'}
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

export function ArtworkVaultPane({ onError }: { onError(message: string): void }) {
  const [packs, setPacks] = useState<ArtworkPackRecord[]>([]);
  const [facets, setFacets] = useState<VaultFacets>({
    totalAssets: 0,
    packCount: 0,
    categories: [],
    styles: [],
    tiers: [],
  });
  const [assets, setAssets] = useState<ArtworkAssetRecord[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [projects, setProjects] = useState<Project[]>([]);
  const [targetProjectId, setTargetProjectId] = useState<string>('');

  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [style, setStyle] = useState('');
  const [tier, setTier] = useState<AssetTier | ''>('');
  const [riggedOnly, setRiggedOnly] = useState(false);
  const [maxTriangles, setMaxTriangles] = useState(20_000);
  const [showPacks, setShowPacks] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [inspectAsset, setInspectAsset] = useState<ArtworkAssetRecord | null>(null);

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
      setTargetProjectId((prev) => prev || (projs[0] ? String(projs[0].id) : ''));
    } catch (e) {
      fail(e);
    }
  }, [fail]);

  const refreshAssets = useCallback(async () => {
    try {
      const list = await unwrap(
        api.artworkVault.search({
          query: query.trim() || undefined,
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
      fail(e);
    }
  }, [query, category, style, tier, riggedOnly, maxTriangles, fail]);

  useEffect(() => {
    void refreshMeta();
  }, [refreshMeta]);

  useEffect(() => {
    void refreshAssets();
  }, [refreshAssets]);

  useEffect(() => {
    let active = true;
    for (const a of assets) {
      if (!a.thumbRelPath || thumbs[a.id]) continue;
      void unwrap(api.artworkVault.thumbnail({ assetId: a.id }))
        .then((dataUrl) => {
          if (!active || !dataUrl) return;
          setThumbs((prev) => (prev[a.id] ? prev : { ...prev, [a.id]: dataUrl }));
        })
        .catch(() => undefined);
    }
    return () => {
      active = false;
    };
  }, [assets, thumbs]);

  async function handleInstallPack() {
    setBusy(true);
    setNotice(null);
    try {
      const zipPath = await unwrap(api.artworkVault.pickPack());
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

  async function handleRemovePack(packId: string) {
    setBusy(true);
    try {
      await unwrap(api.artworkVault.removePack({ packId }));
      setNotice(`Removed pack ${packId}.`);
      await Promise.all([refreshMeta(), refreshAssets()]);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  async function handleStageAsset(asset: ArtworkAssetRecord) {
    if (!targetProjectId) {
      onError('Add a project folder first so Nightport knows where to copy this asset.');
      return;
    }
    setBusy(true);
    try {
      const res = await unwrap(api.artworkVault.stageToGame({ assetId: asset.id, gameId: targetProjectId }));
      setNotice(`Copied "${asset.name}" to ${res.destPath} and updated assets/provenance.md.`);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="settings" data-testid="artwork-vault-pane">
      <div className="page vault-page">
        <div className="assets-head">
          <div>
            <h1>Asset Vault</h1>
            <p className="page-intro">
              Local 3D models, materials, and audio packs. Install a verified ZIP pack once and copy items into any
              project with license notes recorded automatically.
            </p>
          </div>
          <div className="assets-head-actions">
            <button type="button" className="secondary" onClick={() => setShowPacks((v) => !v)}>
              Installed packs ({facets.packCount})
            </button>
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

        {notice && <div className="set-card vault-notice">{notice}</div>}

        {showPacks && (
          <SettingsGroup title="Installed packs">
            {packs.length === 0 ? (
              <div className="vault-empty-row muted">
                No packs installed yet. Use "Install pack from file" to add a verified ZIP asset pack.
              </div>
            ) : (
              <ul className="vault-pack-list">
                {packs.map((p) => (
                  <li key={p.id} className="vault-pack-row">
                    <div>
                      <strong>
                        {p.name} <span className="muted">v{p.version}</span>
                      </strong>
                      <div className="muted vault-meta-line">
                        {p.assetCount} assets · {p.license} · by {p.author} ·{' '}
                        <span className="mono">{p.sha256.slice(0, 12)}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="secondary small"
                      disabled={busy}
                      onClick={() => void handleRemovePack(p.id)}
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </SettingsGroup>
        )}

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
          <select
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
          </select>
          <select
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
          </select>
          <select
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
          </select>
          <select
            className="text-input"
            value={targetProjectId}
            onChange={(e) => setTargetProjectId(e.target.value)}
            aria-label="Target project"
          >
            {projects.length === 0 ? (
              <option value="">No projects yet</option>
            ) : (
              projects.map((p) => (
                <option key={p.id} value={String(p.id)}>
                  Copy to: {p.name}
                </option>
              ))
            )}
          </select>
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
            Showing {assets.length} of {facets.totalAssets} local assets
          </span>
        </div>

        {assets.length === 0 ? (
          <div className="set-card vault-empty">
            <strong>{facets.totalAssets === 0 ? 'Your Asset Vault is empty' : 'No assets match those filters'}</strong>
            <p className="muted">
              {facets.totalAssets === 0
                ? 'Install a verified ZIP asset pack from your computer to browse, inspect in 3D, and copy assets into any project.'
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
                      <button type="button" className="secondary small" onClick={() => setInspectAsset(a)}>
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
                onClick={() => void handleStageAsset(inspectAsset)}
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
