// Create Studio: connects your own Tripo3D, Meshy, ElevenLabs, and local ComfyUI accounts
// behind hard daily/per-project USD spend caps and native main-process approval confirmation.
import { useCallback, useEffect, useState } from 'react';
import type {
  CreateAssetKind,
  CreateJobRecord,
  CreateProvider,
  CreateProviderStatus,
  CreateSpendCap,
  Project,
} from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { SettingRow, SettingsGroup } from './SettingsKit';

export function CreateStudioPane({ onError }: { onError(message: string): void }) {
  const [providers, setProviders] = useState<CreateProviderStatus[]>([]);
  const [dailyCap, setDailyCap] = useState<CreateSpendCap | null>(null);
  const [jobs, setJobs] = useState<CreateJobRecord[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);

  const [keyDrafts, setKeyDrafts] = useState<Record<string, string>>({});
  const [capDraft, setCapDraft] = useState('5.00');

  const [provider, setProvider] = useState<CreateProvider>('tripo3d');
  const [assetKind, setAssetKind] = useState<CreateAssetKind>('3d_kit');
  const [polyTier, setPolyTier] = useState<'low_poly' | 'mid_poly' | 'high_poly' | 'rigged_character'>('low_poly');
  const [gameId, setGameId] = useState<string>('');
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const fail = useCallback((e: unknown) => onError(e instanceof Error ? e.message : String(e)), [onError]);

  const loadAll = useCallback(async () => {
    try {
      const [prov, cap, list, projs] = await Promise.all([
        unwrap(api.createStudio.providers()),
        unwrap(api.createStudio.getSpendCap({ scope: 'global_daily' })),
        unwrap(api.createStudio.listJobs({ limit: 40 })),
        unwrap(api.projects.list()),
      ]);
      setProviders(prov);
      setDailyCap(cap);
      setCapDraft(cap.maxUsd.toFixed(2));
      setJobs(list);
      setProjects(projs);
      setGameId((prev) => prev || (projs[0] ? String(projs[0].id) : ''));
    } catch (e) {
      fail(e);
    }
  }, [fail]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function saveKey(p: 'meshy' | 'tripo3d' | 'elevenlabs', remove = false) {
    setBusy(true);
    try {
      const val = remove ? null : (keyDrafts[p] ?? '').trim();
      if (!remove && !val) return;
      await unwrap(api.createStudio.setProviderKey({ provider: p, apiKey: val }));
      setKeyDrafts((prev) => ({ ...prev, [p]: '' }));
      setNotice(remove ? `Removed ${p} key from this device.` : `Saved ${p} key on this device.`);
      await loadAll();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  async function saveDailyCap() {
    const val = Number(capDraft);
    if (!Number.isFinite(val) || val < 0) {
      onError('Enter a valid non-negative USD cap.');
      return;
    }
    setBusy(true);
    try {
      const updated = await unwrap(api.createStudio.setSpendCap({ scope: 'global_daily', maxUsd: val }));
      setDailyCap(updated);
      setNotice(`Daily spend cap updated to $${updated.maxUsd.toFixed(2)}.`);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  async function handleRequestJob() {
    if (!prompt.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      const job = await unwrap(
        api.createStudio.requestJob({
          gameId: gameId || null,
          provider,
          assetKind: provider === 'elevenlabs' ? 'sfx' : assetKind,
          polyTier,
          prompt: prompt.trim(),
        }),
      );
      setPrompt('');
      setNotice(
        `Queued ${job.provider} request ($${job.estimatedUsd.toFixed(2)} estimated). Review and approve below before any call runs.`,
      );
      await loadAll();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  async function handleApprove(job: CreateJobRecord) {
    setBusy(true);
    try {
      const done = await unwrap(api.createStudio.approveJob({ jobId: job.id }));
      setNotice(`Completed ${done.provider} job ($${done.actualUsd.toFixed(2)}). Saved to ${done.outputPath}.`);
      await loadAll();
    } catch (e) {
      fail(e);
      await loadAll();
    } finally {
      setBusy(false);
    }
  }

  async function handleDeny(jobId: string) {
    setBusy(true);
    try {
      await unwrap(api.createStudio.denyJob({ jobId }));
      setNotice('Denied generation request. No call was made.');
      await loadAll();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  const pendingJobs = jobs.filter((j) => j.status === 'pending_approval');
  const historyJobs = jobs.filter((j) => j.status !== 'pending_approval');

  return (
    <section className="settings" data-testid="create-studio-pane">
      <div className="page">
        <h1>Create Studio</h1>
        <p className="page-intro">
          Generate original 3D models, modular kits, textures, and sound effects with your own API keys or local
          ComfyUI. Every request asks for confirmation and respects your daily spend cap.
        </p>

        {notice && <div className="set-card vault-notice">{notice}</div>}

        <SettingsGroup
          title="Your API keys"
          description="Keys stay on this device in encrypted OS storage and are sent only to the provider you choose."
        >
          {providers.map((p) => (
            <SettingRow key={p.provider} label={p.label} hint={p.licenseNote} stack={p.provider !== 'comfyui'}>
              {p.provider === 'comfyui' ? (
                <span className="badge">{p.configured ? 'Ready' : 'Not set'}</span>
              ) : (
                <div className="create-key-row">
                  <span className="badge">{p.configured ? 'Saved' : 'Not set'}</span>
                  <input
                    type="password"
                    className="text-input"
                    placeholder={`Paste ${p.provider} API key`}
                    value={keyDrafts[p.provider] ?? ''}
                    onChange={(e) => setKeyDrafts((prev) => ({ ...prev, [p.provider]: e.target.value }))}
                  />
                  <button
                    type="button"
                    className="secondary small"
                    disabled={busy}
                    onClick={() => void saveKey(p.provider as 'meshy' | 'tripo3d' | 'elevenlabs', false)}
                  >
                    Save key
                  </button>
                  {p.configured && (
                    <button
                      type="button"
                      className="secondary small"
                      disabled={busy}
                      onClick={() => void saveKey(p.provider as 'meshy' | 'tripo3d' | 'elevenlabs', true)}
                    >
                      Clear
                    </button>
                  )}
                </div>
              )}
            </SettingRow>
          ))}
        </SettingsGroup>

        <SettingsGroup title="Daily spend cap">
          <SettingRow
            label="Maximum daily spend"
            hint={
              dailyCap
                ? `Spent today: $${dailyCap.spentUsd.toFixed(2)} · Pending: $${dailyCap.pendingUsd.toFixed(2)} · Remaining: $${dailyCap.remainingUsd.toFixed(2)} of $${dailyCap.maxUsd.toFixed(2)}`
                : 'Blocks paid generation requests once your daily cap is reached.'
            }
          >
            <div className="create-cap-row">
              <input
                type="number"
                className="text-input orch-num"
                min={0}
                max={10000}
                step={0.5}
                value={capDraft}
                onChange={(e) => setCapDraft(e.target.value)}
                aria-label="Daily spend cap in USD"
              />
              <button type="button" className="secondary small" disabled={busy} onClick={() => void saveDailyCap()}>
                Update cap
              </button>
            </div>
          </SettingRow>
        </SettingsGroup>

        <SettingsGroup
          title="New generation request"
          description="Requests wait for your explicit approval before anything is sent."
        >
          <div className="create-form">
            <div className="create-select-grid">
              <select
                className="text-input"
                value={provider}
                onChange={(e) => {
                  const next = e.target.value as CreateProvider;
                  setProvider(next);
                  if (next === 'elevenlabs') setAssetKind('sfx');
                }}
                aria-label="Generation provider"
              >
                <option value="tripo3d">Tripo3D</option>
                <option value="meshy">Meshy</option>
                <option value="elevenlabs">ElevenLabs sound effects</option>
                <option value="comfyui">Local ComfyUI ($0)</option>
              </select>
              <select
                className="text-input"
                value={provider === 'elevenlabs' ? 'sfx' : assetKind}
                disabled={provider === 'elevenlabs'}
                onChange={(e) => setAssetKind(e.target.value as CreateAssetKind)}
                aria-label="Asset kind"
              >
                <option value="3d_kit">Modular kit (15-20 props)</option>
                <option value="3d_model">Single 3D model</option>
                <option value="texture">Material texture</option>
                <option value="sfx">Sound effect</option>
              </select>
              <select
                className="text-input"
                value={polyTier}
                onChange={(e) => setPolyTier(e.target.value as typeof polyTier)}
                aria-label="Detail level"
              >
                <option value="low_poly">Low detail (up to 2,000 triangles)</option>
                <option value="mid_poly">Medium detail (up to 6,000 triangles)</option>
                <option value="high_poly">High detail (up to 18,000 triangles)</option>
                <option value="rigged_character">Rigged character</option>
              </select>
              <select
                className="text-input"
                value={gameId}
                onChange={(e) => setGameId(e.target.value)}
                aria-label="Target project"
              >
                <option value="">Save to Vault folder</option>
                {projects.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    Project: {p.name}
                  </option>
                ))}
              </select>
            </div>
            <textarea
              className="text-input"
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Describe the original 3D model, modular kit, texture, or sound effect..."
              data-testid="create-prompt-input"
            />
            <div className="create-form-foot">
              <button
                type="button"
                className="primary"
                disabled={busy || !prompt.trim()}
                onClick={() => void handleRequestJob()}
                data-testid="request-create-job-btn"
              >
                Queue for approval
              </button>
            </div>
          </div>
        </SettingsGroup>

        {pendingJobs.length > 0 && (
          <SettingsGroup title={`Waiting for approval (${pendingJobs.length})`} bare>
            <div className="create-job-list">
              {pendingJobs.map((j) => (
                <div key={j.id} className="set-card create-job-card pending" data-testid={`create-approval-card-${j.id}`}>
                  <div className="create-job-info">
                    <strong>
                      {j.provider} · {j.assetKind} · ${j.estimatedUsd.toFixed(2)} est.
                    </strong>
                    <div className="create-job-prompt">{j.prompt}</div>
                    <div className="muted vault-meta-line">
                      Detail: {j.polyTier} · Confirmation dialog required before running
                    </div>
                  </div>
                  <div className="create-job-actions">
                    <button
                      type="button"
                      className="secondary small"
                      disabled={busy}
                      onClick={() => void handleDeny(j.id)}
                    >
                      Deny
                    </button>
                    <button
                      type="button"
                      className="primary small"
                      disabled={busy}
                      onClick={() => void handleApprove(j)}
                    >
                      Approve and run
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </SettingsGroup>
        )}

        <SettingsGroup title={`Recent runs (${historyJobs.length})`} bare>
          {historyJobs.length === 0 ? (
            <div className="set-card vault-empty-row muted">No completed or denied runs yet.</div>
          ) : (
            <div className="create-job-list">
              {historyJobs.map((j) => (
                <div key={j.id} className="set-card create-job-card">
                  <div className="create-job-info">
                    <strong>
                      {j.provider} · {j.assetKind} · <span className="muted">{j.status}</span>
                    </strong>
                    <div className="muted create-job-prompt">{j.prompt}</div>
                    {j.outputPath && (
                      <div className="mono muted vault-meta-line">
                        {j.outputPath} {j.provenanceLogged ? '(provenance logged)' : ''}
                      </div>
                    )}
                    {j.error && <div className="create-job-error">{j.error}</div>}
                  </div>
                  <span className="mono">${j.actualUsd.toFixed(2)}</span>
                </div>
              ))}
            </div>
          )}
        </SettingsGroup>
      </div>
    </section>
  );
}
