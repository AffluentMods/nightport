// Make: a picture is asked of a chat; models and sounds go to my own Tripo3D, Meshy and ElevenLabs, behind a hard daily USD spend cap and
// a confirmation in the main process before anything runs. A status bar at the top shows each
// provider (a click connects one in a small popover) and the day's spend; then the prompt and its
// controls, waiting approvals, and the recent runs. Opened in a project, it saves there by default.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type {
  CreateJobRecord,
  CreateProvider,
  CreateProviderStatus,
  CreateSpendCap,
  Project,
} from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { MAKER as SHORT, kindOf, makerOf, stateOf } from '../createWords';
import { useRedactor } from '../recording';
import { NO_LIVE_TOOLS, toolConnection, type Connection, type LiveTools } from '../getStarted/liveStatus';
import { Select } from './Select';

type Detail = 'low_poly' | 'mid_poly' | 'high_poly';

/** What is made: a picture is a chat's job, a model or a sound goes to one of the services. */
type MakeKind = 'picture' | '3d' | 'sound';

/** The page opened to make another one like a file. */
export interface MakeStart {
  kind: MakeKind;
  prompt: string;
  /** Another number each time, so the page starts over. */
  key: number;
}

const KINDS: readonly (readonly [MakeKind, string])[] = [
  ['picture', 'Picture'],
  ['3d', '3D model'],
  ['sound', 'Sound'],
];

const EXAMPLE: Record<MakeKind, string> = {
  picture: 'Describe a picture: a small wooden harbor lantern at dusk, warm light, plain background',
  '3d': 'Describe one 3D model: a small wooden harbor lantern, low detail, warm light',
  sound: 'Describe a sound effect: a short wooden door creak, no music',
};

const DETAIL: Record<Detail, string> = {
  low_poly: 'Low detail (up to 2,000 triangles)',
  mid_poly: 'Medium detail (up to 6,000 triangles)',
  high_poly: 'High detail (up to 18,000 triangles)',
};

/** How often the page asks how a run is going; only while one runs. */
const RUNNING_REFRESH_MS = 5_000;

/** A small popover under a status chip: closes on Esc or a click outside. */
function ChipPopover({ label, onClose, children }: { label: string; onClose(): void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const closeNow = useRef(onClose);
  closeNow.current = onClose;
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('input, button')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeNow.current();
    };
    const onDown = (e: MouseEvent) => {
      const el = ref.current;
      if (el && !el.contains(e.target as Node) && !(e.target as HTMLElement).closest('.create-chip-wrap.open'))
        closeNow.current();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onDown);
    };
  }, []);
  return (
    <div ref={ref} className="create-chip-pop" role="dialog" aria-label={label}>
      {children}
    </div>
  );
}

export function CreateStudioPane({
  projectId = null,
  scopedId = null,
  start = null,
  onAsk,
  onError,
}: {
  /** The project open in the shell: new runs save there by default. */
  projectId?: number | null;
  /** Set: only this project's runs show, and only it is offered as the target. */
  scopedId?: number | null;
  /** Asked for from a file's details: the kind and the words it was made from. */
  start?: MakeStart | null;
  /** A new chat in a project with these words in its box, not sent. */
  onAsk(projectId: number, words: string): void;
  onError(message: string): void;
}) {
  const rec = useRedactor();
  const [providers, setProviders] = useState<CreateProviderStatus[]>([]);
  // My MCP servers: a Tripo or ElevenLabs server there already works in my chats, key or not.
  const [mcp, setMcp] = useState<LiveTools>(NO_LIVE_TOOLS);
  const [dailyCap, setDailyCap] = useState<CreateSpendCap | null>(null);
  const [jobs, setJobs] = useState<CreateJobRecord[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);

  const [open, setOpen] = useState<string | null>(null);
  const [keyDraft, setKeyDraft] = useState('');
  const [capDraft, setCapDraft] = useState('5.00');

  const [kind, setKind] = useState<MakeKind>(start?.kind ?? '3d');
  const [modelMaker, setModelMaker] = useState<Exclude<CreateProvider, 'elevenlabs'>>('tripo3d');
  const provider: CreateProvider = kind === 'sound' ? 'elevenlabs' : modelMaker;
  const [polyTier, setPolyTier] = useState<Detail>('low_poly');
  // The open project, or the Vault folder; never whichever project sorts first.
  const [gameId, setGameId] = useState<string>(projectId != null ? String(projectId) : '');
  const [prompt, setPrompt] = useState(start?.prompt ?? '');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const fail = useCallback((e: unknown) => onError(e instanceof Error ? e.message : String(e)), [onError]);

  useEffect(() => {
    setGameId(projectId != null ? String(projectId) : '');
  }, [projectId]);

  const loadAll = useCallback(async () => {
    try {
      const [prov, cap, list, projs] = await Promise.all([
        unwrap(api.createStudio.providers()),
        unwrap(api.createStudio.getSpendCap({ scope: 'global_daily' })),
        unwrap(api.createStudio.listJobs({ limit: 40 })),
        unwrap(api.projects.list()),
      ]);
      setProviders(prov);
      void unwrap(api.mcp.list())
        .then((m) => setMcp({ servers: m.servers, createKeys: [] }))
        .catch(() => setMcp(NO_LIVE_TOOLS));
      setDailyCap(cap);
      setCapDraft(cap.maxUsd.toFixed(2));
      setJobs(list);
      setProjects(projs);
    } catch (e) {
      fail(e);
    }
  }, [fail]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // A model takes minutes: while one is being made, the runs and the day's spend are read again.
  const running = jobs.some((j) => j.status === 'running');
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => {
      void Promise.all([
        unwrap(api.createStudio.listJobs({ limit: 40 })),
        unwrap(api.createStudio.getSpendCap({ scope: 'global_daily' })),
      ])
        .then(([list, cap]) => {
          setJobs(list);
          setDailyCap(cap);
        })
        .catch(() => undefined);
    }, RUNNING_REFRESH_MS);
    return () => clearInterval(timer);
  }, [running]);

  const toggle = (id: string) => {
    setKeyDraft('');
    setOpen((o) => (o === id ? null : id));
  };

  async function saveKey(p: CreateProvider, remove = false) {
    const val = remove ? null : keyDraft.trim();
    if (!remove && !val) return;
    setBusy(true);
    try {
      await unwrap(api.createStudio.setProviderKey({ provider: p, apiKey: val }));
      setKeyDraft('');
      setOpen(null);
      const label = providers.find((x) => x.provider === p)?.label ?? p;
      setNotice(remove ? `Removed the ${label} key from this PC.` : `Saved the ${label} key on this PC.`);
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
      onError('Enter a daily cap in dollars, 0 or more.');
      return;
    }
    setBusy(true);
    try {
      const updated = await unwrap(api.createStudio.setSpendCap({ scope: 'global_daily', maxUsd: val }));
      setDailyCap(updated);
      setOpen(null);
      setNotice(`Daily spend cap set to $${updated.maxUsd.toFixed(2)}.`);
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
          assetKind: provider === 'elevenlabs' ? 'sfx' : '3d_model',
          polyTier,
          prompt: prompt.trim(),
        }),
      );
      setPrompt('');
      setNotice(
        `Queued for ${makerOf(job)}, about $${job.estimatedUsd.toFixed(2)}. Approve it below before anything is sent.`,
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
      setNotice(
        done.status === 'running'
          ? `${makerOf(done)} is making it. That takes a few minutes, and you can leave this page.`
          : `Finished with ${makerOf(done)} ($${done.actualUsd.toFixed(2)}). Saved to ${done.outputPath}.`,
      );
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
      setNotice('Denied the request. Nothing was sent.');
      await loadAll();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  const viaMcp = (prov: CreateProvider): Connection =>
    prov === 'tripo3d'
      ? toolConnection('tripo', mcp)
      : prov === 'meshy'
        ? toolConnection('meshy', mcp)
        : prov === 'elevenlabs'
          ? toolConnection('elevenlabs', mcp)
          : null;
  const inScope = (j: CreateJobRecord) => scopedId == null || j.gameId === String(scopedId);
  const pendingJobs = jobs.filter((j) => j.status === 'pending_approval' && inScope(j));
  const historyJobs = jobs.filter((j) => j.status !== 'pending_approval' && inScope(j));
  const targets = scopedId != null ? projects.filter((p) => p.id === scopedId) : projects;
  const chosen = providers.find((p) => p.provider === provider);
  const projectName = (id: string | null) => {
    const p = id ? projects.find((x) => String(x.id) === id) : null;
    return p ? rec.name(p.name) : 'Vault folder';
  };

  return (
    <section className="assets-page-wrap" data-testid="create-studio-pane">
      <div className="assets-page create-page">
        <header className="create-head">
          <h2>Make something</h2>
          <p className="page-intro">
            Say what you need and it lands in your project&apos;s assets. Nothing is sent or charged until you approve
            it.
          </p>
        </header>
        <div className="segmented create-kinds" role="group" aria-label="What to make">
          {KINDS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={kind === id}
              onClick={() => setKind(id)}
              data-testid={`create-kind-${id}`}
            >
              {label}
            </button>
          ))}
        </div>
        <div
          className="create-status-bar"
          role="toolbar"
          aria-label="Providers and spend"
          data-testid="create-status-bar"
        >
          {providers.map((p) => {
            const id = `provider-${p.provider}`;
            return (
              <div key={p.provider} className={`create-chip-wrap${open === id ? ' open' : ''}`}>
                <button
                  type="button"
                  className={`create-chip${p.configured ? ' ready' : viaMcp(p.provider) ? ' mcp' : ''}`}
                  aria-expanded={open === id}
                  aria-haspopup="dialog"
                  onClick={() => toggle(id)}
                  data-testid={`create-chip-${p.provider}`}
                >
                  <span className="create-chip-dot" aria-hidden="true" />
                  {SHORT[p.provider] ?? p.label}
                  <span className="create-chip-state">
                    {p.configured ? 'Ready' : viaMcp(p.provider) ? 'In your chats' : 'Connect'}
                  </span>
                </button>
                {open === id && (
                  <ChipPopover label={`${SHORT[p.provider] ?? p.label} setup`} onClose={() => setOpen(null)}>
                    {viaMcp(p.provider) && (
                      <p className="create-pop-mcp" data-testid={`create-mcp-${p.provider}`}>
                        Connected through its MCP server{viaMcp(p.provider) === 'oauth' ? ' (signed in)' : ''}, so your
                        chats can already make things with {SHORT[p.provider]}. Each job asks you first. Add an API key
                        only if you also want to queue jobs from this page.
                      </p>
                    )}
                    <p className="muted create-pop-note">{p.licenseNote}</p>
                    <input
                      type="password"
                      className="text-input"
                      placeholder={
                        p.configured
                          ? `Replace the ${SHORT[p.provider] ?? p.label} API key`
                          : `Paste your ${SHORT[p.provider] ?? p.label} API key`
                      }
                      value={keyDraft}
                      onChange={(e) => setKeyDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void saveKey(p.provider);
                      }}
                      aria-label={`${SHORT[p.provider] ?? p.label} API key`}
                      data-testid={`create-key-${p.provider}`}
                    />
                    <p className="muted create-pop-note">
                      Kept on this PC in encrypted system storage and sent only to {SHORT[p.provider] ?? p.label}.
                    </p>
                    <div className="create-pop-actions">
                      {p.configured && (
                        <button
                          type="button"
                          className="secondary small"
                          disabled={busy}
                          onClick={() => void saveKey(p.provider, true)}
                        >
                          Remove key
                        </button>
                      )}
                      <button
                        type="button"
                        className="primary small"
                        disabled={busy || !keyDraft.trim()}
                        onClick={() => void saveKey(p.provider)}
                      >
                        Save key
                      </button>
                    </div>
                  </ChipPopover>
                )}
              </div>
            );
          })}
          <span className="create-status-sep" aria-hidden="true" />
          <div className={`create-chip-wrap${open === 'cap' ? ' open' : ''}`}>
            <button
              type="button"
              className="create-chip create-cap-chip"
              aria-expanded={open === 'cap'}
              aria-haspopup="dialog"
              onClick={() => toggle('cap')}
              data-testid="create-cap-chip"
            >
              Daily cap{' '}
              <span className="mono">
                {dailyCap ? `$${dailyCap.spentUsd.toFixed(2)} / $${dailyCap.maxUsd.toFixed(2)}` : '...'}
              </span>
            </button>
            {open === 'cap' && (
              <ChipPopover label="Daily spend cap" onClose={() => setOpen(null)}>
                <p className="muted create-pop-note">
                  {dailyCap
                    ? `Spent today $${dailyCap.spentUsd.toFixed(2)}, waiting $${dailyCap.pendingUsd.toFixed(2)}, left $${dailyCap.remainingUsd.toFixed(2)}.`
                    : 'Paid requests stop once the day reaches this.'}
                </p>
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
                  <button type="button" className="primary small" disabled={busy} onClick={() => void saveDailyCap()}>
                    Set cap
                  </button>
                </div>
              </ChipPopover>
            )}
          </div>
        </div>

        <div className="create-compose set-card">
          <textarea
            className="text-input create-prompt"
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={EXAMPLE[kind]}
            aria-label="What to make"
            data-testid="create-prompt-input"
          />
          <div className="create-select-grid">
            {kind === '3d' && (
              <label className="create-field">
                <span>Made with</span>
                <Select
                  className="text-input"
                  value={modelMaker}
                  onChange={(e) => setModelMaker(e.target.value as typeof modelMaker)}
                  aria-label="Which service makes it"
                >
                  <option value="tripo3d">Tripo3D</option>
                  <option value="meshy">Meshy</option>
                </Select>
              </label>
            )}
            {kind === '3d' && (
              <label className="create-field">
                <span>Detail</span>
                <Select
                  className="text-input"
                  value={polyTier}
                  onChange={(e) => setPolyTier(e.target.value as Detail)}
                  aria-label="Detail level"
                >
                  {(Object.keys(DETAIL) as Detail[]).map((d) => (
                    <option key={d} value={d}>
                      {DETAIL[d]}
                    </option>
                  ))}
                </Select>
              </label>
            )}
            <label className="create-field">
              <span>{kind === 'picture' ? 'Ask in' : 'Save to'}</span>
              <Select
                className="text-input"
                value={gameId}
                onChange={(e) => setGameId(e.target.value)}
                aria-label="Target project"
                data-testid="create-target"
              >
                {scopedId == null && (
                  <option value="">{kind === 'picture' ? 'Choose a project' : 'Save to the Vault folder'}</option>
                )}
                {targets.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    Project: {rec.name(p.name)}
                  </option>
                ))}
              </Select>
            </label>
          </div>
          <div className="create-form-foot">
            <span className="muted">
              {kind === 'picture'
                ? 'A chat makes pictures, with what you set up in Settings, Images and local AI. It opens with your words in its box.'
                : chosen && !chosen.configured
                  ? viaMcp(chosen.provider)
                    ? `${SHORT[chosen.provider]} works in your chats through its MCP server: ask a chat to make this, or add a key above to queue it here.`
                    : `${SHORT[chosen.provider]} isn't connected yet: use its button above.`
                  : chosen
                    ? `About $${chosen.estimateUsd.toFixed(2)} on your ${SHORT[chosen.provider]} account. Nothing is sent until you approve it.`
                    : 'Nothing is sent until you approve it.'}
            </span>
            {kind === 'picture' ? (
              <button
                type="button"
                className="primary"
                disabled={!prompt.trim() || !gameId}
                onClick={() =>
                  onAsk(
                    Number(gameId),
                    `Make this picture and save it in the project's assets folder: ${prompt.trim()}`,
                  )
                }
                data-testid="create-ask-chat"
              >
                Open a chat with this
              </button>
            ) : (
              <button
                type="button"
                className="primary"
                disabled={busy || !prompt.trim() || !chosen?.configured}
                onClick={() => void handleRequestJob()}
                data-testid="request-create-job-btn"
              >
                Queue for approval
              </button>
            )}
          </div>
        </div>

        {notice && <div className="set-card vault-notice">{rec.text(notice)}</div>}

        {pendingJobs.length > 0 && (
          <section className="create-section">
            <h2>Waiting for approval ({pendingJobs.length})</h2>
            <div className="create-job-list">
              {pendingJobs.map((j) => (
                <div
                  key={j.id}
                  className="set-card create-job-card pending"
                  data-testid={`create-approval-card-${j.id}`}
                >
                  <div className="create-job-info">
                    <strong>
                      {makerOf(j)} · {kindOf(j)} · about ${j.estimatedUsd.toFixed(2)}
                    </strong>
                    <div className="create-job-prompt">{j.prompt}</div>
                    <div className="muted vault-meta-line">
                      {j.assetKind === 'sfx' ? '' : `${DETAIL[j.polyTier] ?? j.polyTier} · `}To: {projectName(j.gameId)}{' '}
                      · A confirmation comes before it runs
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
          </section>
        )}

        <section className="create-section" data-testid="create-recent">
          <h2>Recent runs ({historyJobs.length})</h2>
          {historyJobs.length === 0 ? (
            <div className="set-card vault-empty-row muted">
              {scopedId != null ? 'No runs for this project yet.' : 'No finished or denied runs yet.'}
            </div>
          ) : (
            <div className="create-run-grid">
              {historyJobs.map((j) => (
                <article key={j.id} className={`set-card create-run-card status-${j.status}`}>
                  <div className="create-run-head">
                    <span className="badge">{makerOf(j)}</span>
                    <span className="muted">{kindOf(j)}</span>
                    <span className="spacer" />
                    <span className="mono">
                      {j.status === 'running' ? `about $${j.estimatedUsd.toFixed(2)}` : `$${j.actualUsd.toFixed(2)}`}
                    </span>
                  </div>
                  <p className="create-run-prompt">{j.prompt}</p>
                  <div className="muted create-run-meta">
                    {stateOf(j)}
                    {scopedId == null ? ` · ${projectName(j.gameId)}` : ''}
                  </div>
                  {j.outputPath && (
                    <div className="mono muted create-run-path" title={rec.path(j.outputPath)}>
                      {rec.path(j.outputPath)} {j.provenanceLogged ? '(provenance logged)' : ''}
                    </div>
                  )}
                  {j.error && <div className="create-job-error">{j.error}</div>}
                </article>
              ))}
            </div>
          )}
        </section>
      </div>
    </section>
  );
}
