import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import {
  PROFILE_COLORS,
  type Connection,
  type ModelProfile,
  type ProfileIcon,
  type PublicConnectionKind,
} from '../../electron/shared/profiles';
import type { ProviderId, ProviderStatus, SetupClientInfo } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { labelForColor, PROFILE_ICON_LIST, PROVIDER_UI_BY_KIND, PROVIDER_UI_LIST } from '../public-ui/catalog';
import { validateConnectionDraft, type ProfilesStoreValue } from '../public-ui/profilesStore';
import { useRedactor } from '../recording';
import { confirmDiscard } from './ConfirmDialog';
import { BrandMark, Icon } from './Icon';
import { ProfileChip, ProfileGlyph } from './ProfileGlyph';
import { Select } from './Select';
import './first-run-18.css';

type Step = 'choose' | 'connect';

export type SubscriptionCliId = 'claude' | 'codex' | 'gemini';

interface CliCheckRow {
  id: SubscriptionCliId;
  name: string;
  state: 'ready' | 'unverified' | 'needs-sign-in' | 'not-installed';
  detail: string;
}

interface LocalProbe {
  loading: boolean;
  failed: boolean;
  clis: CliCheckRow[];
  ollamaState: 'running' | 'no-models' | 'installed' | 'not-found';
  ollamaModels: string[];
  ollamaDetail: string;
}

const CLI_IDS: { id: SubscriptionCliId; name: string }[] = [
  { id: 'claude', name: 'Claude Code' },
  { id: 'codex', name: 'Codex' },
  { id: 'gemini', name: 'Antigravity / Gemini CLI' },
];

/**
 * Antigravity CLI's status check only runs `agy --version` and defers auth until the first message,
 * so `ok: true` without an explicit verified sign-in must be treated as installed-unverified.
 */
export function isGeminiSignInUnverified(status: ProviderStatus): boolean {
  if (status.id !== 'gemini' || !status.ok) return false;
  const detail = status.detail ?? '';
  if (
    /sign-in\s+is\s+checked\s+on\s+the\s+first\s+message|sign-?in\s+(?:unverified|unchecked|not\s+checked)/i.test(
      detail,
    )
  ) {
    return true;
  }
  return !/\bsigned\s+in\b|\blogged\s+in\b|\bfake\b/i.test(detail);
}

/** True only when a subscription CLI status confirms a verified sign-in. */
export function isVerifiedCliReady(status: ProviderStatus): boolean {
  if (!status.ok) return false;
  if (status.id === 'claude' || status.id === 'codex') return true;
  if (status.id === 'gemini') return !isGeminiSignInUnverified(status);
  return false;
}

const INITIAL_PROBE: LocalProbe = {
  loading: true,
  failed: false,
  clis: CLI_IDS.map((c) => ({ id: c.id, name: c.name, state: 'not-installed', detail: 'Checking...' })),
  ollamaState: 'not-found',
  ollamaModels: [],
  ollamaDetail: 'Checking local Ollama...',
};

function classifyLocalProbe(statuses: ProviderStatus[], clients: SetupClientInfo[]): LocalProbe {
  const byStatus = new Map(statuses.map((s) => [s.id, s]));
  const byClient = new Map(clients.map((c) => [c.id, c]));

  const clis: CliCheckRow[] = CLI_IDS.map(({ id, name }) => {
    const st = byStatus.get(id);
    const cl = byClient.get(id);
    if (st && isVerifiedCliReady(st)) {
      return { id, name, state: 'ready', detail: st.detail || 'Signed in' };
    }
    if (st && isGeminiSignInUnverified(st)) {
      return {
        id,
        name,
        state: 'unverified',
        detail: st.detail || 'Installed, sign-in unverified',
      };
    }
    const installed = Boolean(cl?.found || st?.path);
    if (installed) {
      return {
        id,
        name,
        state: 'needs-sign-in',
        detail: st?.detail || cl?.detail || 'Installed, sign in needed',
      };
    }
    return {
      id,
      name,
      state: 'not-installed',
      detail: st?.detail || cl?.detail || 'Not installed',
    };
  });

  const ollamaClient = byClient.get('ollama');
  const ollamaStatus = byStatus.get('ollama');
  const ollamaModels = (ollamaClient?.models ?? []).filter(Boolean);
  let ollamaState: LocalProbe['ollamaState'] = 'not-found';
  if (ollamaModels.length > 0) {
    ollamaState = 'running';
  } else if (ollamaStatus?.ok) {
    ollamaState = 'no-models';
  } else if (ollamaClient?.found) {
    ollamaState = 'installed';
  }

  const ollamaDetail =
    ollamaState === 'running'
      ? `Running locally (${ollamaModels.length} ${ollamaModels.length === 1 ? 'model' : 'models'}: ${ollamaModels.slice(0, 3).join(', ')})`
      : ollamaState === 'no-models'
        ? ollamaStatus?.detail || 'Running, but no models are installed yet'
        : ollamaState === 'installed'
          ? 'Installed, not running right now'
          : ollamaStatus?.detail || ollamaClient?.detail || 'Not running at http://127.0.0.1:11434';

  return {
    loading: false,
    failed: false,
    clis,
    ollamaState,
    ollamaModels,
    ollamaDetail,
  };
}

function defaultProfileName(kind: PublicConnectionKind): string {
  return kind === 'ollama' ? 'Local Model' : `${PROVIDER_UI_BY_KIND[kind].shortName} Main`;
}

export function FirstRunOnboarding({
  store,
  onComplete,
  onDismiss,
  onUseCli,
}: {
  store: ProfilesStoreValue;
  onComplete(result: { connection: Connection; profile: ModelProfile }): void;
  onDismiss?(): void;
  /** Starts a first chat directly with a verified local subscription CLI when the host supports it. */
  onUseCli?(provider: Extract<ProviderId, SubscriptionCliId>): Promise<void> | void;
}) {
  const rec = useRedactor();
  const baseId = useId();
  const [step, setStep] = useState<Step>('choose');
  const [kind, setKind] = useState<PublicConnectionKind>('gemini');
  const [draftKeys, setDraftKeys] = useState<Partial<Record<PublicConnectionKind, string>>>({});
  const [showKey, setShowKey] = useState(false);
  const [draftUrls, setDraftUrls] = useState<Partial<Record<PublicConnectionKind, string>>>({});
  const [model, setModel] = useState<string>(PROVIDER_UI_BY_KIND.gemini.fallbackModels[0]!);
  const [profileName, setProfileName] = useState(defaultProfileName('gemini'));
  const [icon, setIcon] = useState<ProfileIcon>(PROVIDER_UI_BY_KIND.gemini.defaultIcon);
  const [color, setColor] = useState<string>(PROVIDER_UI_BY_KIND.gemini.defaultColor);
  const [connecting, setConnecting] = useState(false);
  const [startingCli, setStartingCli] = useState<SubscriptionCliId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [probe, setProbe] = useState<LocalProbe>(INITIAL_PROBE);
  // If addConnection succeeds and addProfile fails, retry reuses this connection instead of duplicating it.
  const [createdConn, setCreatedConn] = useState<Connection | null>(null);
  /** What the key check said, when it failed: the key may still be right (no internet), so the user can go on. */
  const [checkFailed, setCheckFailed] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const submittingRef = useRef(false);
  const userPickedKindRef = useRef(false);
  const userPickedModelRef = useRef(false);
  const userNamedProfileRef = useRef(false);
  const keyInputRef = useRef<HTMLInputElement>(null);
  const urlInputRef = useRef<HTMLInputElement>(null);
  const submitBtnRef = useRef<HTMLButtonElement>(null);
  const tileRefs = useRef<Partial<Record<PublicConnectionKind, HTMLButtonElement | null>>>({});

  const isBusy = connecting || startingCli !== null;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const meta = PROVIDER_UI_BY_KIND[kind];
  const apiKey = draftKeys[kind] ?? '';
  const baseUrl = draftUrls[kind] ?? (meta.baseUrlMode === 'required' ? (meta.defaultBaseUrl ?? '') : '');
  const hasAnyTypedKey = Object.values(draftKeys).some((v) => Boolean(v?.trim()));

  /** The connection made for a key that then changed is taken away again. */
  const dropCreated = useCallback(() => {
    if (createdConn) void store.removeConnection(createdConn.id).catch(() => undefined);
    setCreatedConn(null);
    setCheckFailed(null);
  }, [createdConn, store]);

  useEffect(() => store.pauseFocusRefresh(), [store]);

  const runProbe = useCallback(async (again = false) => {
    setProbe((cur) => ({ ...cur, loading: true, failed: false }));
    try {
      const [statusRes, clientsRes] = await Promise.all([
        typeof api?.providers?.status === 'function' ? unwrap(api.providers.status({ again })).catch(() => null) : null,
        typeof api?.setup?.detectClients === 'function'
          ? unwrap(api.setup.detectClients({ again })).catch(() => null)
          : null,
      ]);
      if (statusRes === null && clientsRes === null) {
        setProbe({
          loading: false,
          failed: true,
          clis: CLI_IDS.map((c) => ({ id: c.id, name: c.name, state: 'not-installed', detail: 'Could not check' })),
          ollamaState: 'not-found',
          ollamaModels: [],
          ollamaDetail: 'Could not check local Ollama right now.',
        });
        return;
      }
      const next = classifyLocalProbe(statusRes ?? [], clientsRes ?? []);
      setProbe(next);
      if (again) setAnnouncement('Finished checking local AIs.');
    } catch {
      setProbe((cur) => ({ ...cur, loading: false, failed: true }));
    }
  }, []);

  useEffect(() => {
    void runProbe(false);
  }, [runProbe]);

  // If Ollama is running with local models and the user has not chosen a provider yet, suggest it on Step 1.
  useEffect(() => {
    if (probe.loading || probe.ollamaState !== 'running') return;
    if (!userPickedKindRef.current && step === 'choose') {
      const m = PROVIDER_UI_BY_KIND.ollama;
      setKind('ollama');
      setIcon(m.defaultIcon);
      setColor(m.defaultColor);
      if (!userNamedProfileRef.current) setProfileName(defaultProfileName('ollama'));
    }
  }, [probe.loading, probe.ollamaState, step]);

  // Keep Ollama's default model synced to real detected local models until the user picks one manually.
  useEffect(() => {
    if (kind !== 'ollama' || userPickedModelRef.current) return;
    const firstDetected = probe.ollamaModels[0];
    if (firstDetected) setModel(firstDetected);
  }, [kind, probe.ollamaModels]);

  const modelOptions = useMemo(() => {
    if (kind === 'ollama' && probe.ollamaModels.length > 0) {
      const merged = [...probe.ollamaModels];
      for (const fallback of meta.fallbackModels) {
        if (!merged.includes(fallback)) merged.push(fallback);
      }
      return merged;
    }
    return [...meta.fallbackModels];
  }, [kind, meta.fallbackModels, probe.ollamaModels]);

  const readyClis = useMemo(() => probe.clis.filter((c) => c.state === 'ready'), [probe.clis]);
  const unverifiedClis = useMemo(() => probe.clis.filter((c) => c.state === 'unverified'), [probe.clis]);
  const needsSignInClis = useMemo(() => probe.clis.filter((c) => c.state === 'needs-sign-in'), [probe.clis]);

  const asking = useRef(false);
  const confirmTypedKeyDiscard = async (): Promise<boolean> => {
    if (!hasAnyTypedKey) return true;
    asking.current = true;
    const ok = await confirmDiscard('the key you pasted');
    asking.current = false;
    return ok;
  };
  /** Leaving with a key pasted asks first: Escape alone must not lose it. */
  const dismiss = async () => {
    if (!onDismiss || isBusy || submittingRef.current || asking.current) return;
    if (!(await confirmTypedKeyDiscard())) return;
    dropCreated();
    onDismiss();
  };
  const startWithReadyCli = async (provider: SubscriptionCliId) => {
    if (!onUseCli || isBusy || submittingRef.current || asking.current) return;
    if (!(await confirmTypedKeyDiscard())) return;
    if (submittingRef.current) return;
    submittingRef.current = true;
    const cliName = CLI_IDS.find((c) => c.id === provider)?.name ?? provider;
    setStartingCli(provider);
    setError(null);
    setAnnouncement(`Starting your first chat with ${cliName}...`);
    try {
      await onUseCli(provider);
      dropCreated();
    } catch (ex) {
      if (mountedRef.current) {
        const msg = ex instanceof Error ? ex.message : String(ex);
        setError(`Could not start ${cliName} chat: ${msg}. Try again or pick another option.`);
      }
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setStartingCli(null);
    }
  };
  const leave = useRef(dismiss);
  leave.current = dismiss;

  // Capture-phase Escape so SettingsPane's window listener does not close all of Settings underneath us.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (
        document.querySelector(
          'dialog:modal, [data-testid="confirm-dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]',
        )
      ) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      void leave.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // Move focus cleanly to the primary control when switching steps.
  const prevStepRef = useRef<Step>('choose');
  useEffect(() => {
    if (prevStepRef.current === step) return;
    prevStepRef.current = step;
    if (step === 'connect') {
      setAnnouncement(`Step 2 of 2: Connect ${meta.shortName}`);
      queueMicrotask(() => {
        if (meta.requiresKey) {
          if (meta.baseUrlMode === 'required' && !baseUrl.trim()) urlInputRef.current?.focus();
          else keyInputRef.current?.focus();
        } else {
          submitBtnRef.current?.focus();
        }
      });
    } else {
      setAnnouncement('Step 1 of 2: Choose an AI');
      queueMicrotask(() => {
        tileRefs.current[kind]?.focus();
      });
    }
  }, [step, kind, meta.shortName, meta.requiresKey, meta.baseUrlMode, baseUrl]);

  const applyKind = (next: PublicConnectionKind) => {
    userPickedKindRef.current = true;
    const m = PROVIDER_UI_BY_KIND[next];
    if (next !== kind) {
      dropCreated();
      userPickedModelRef.current = false;
      userNamedProfileRef.current = false;
    }
    setKind(next);
    setShowKey(false);
    const nextModel =
      next === 'ollama' ? (probe.ollamaModels[0] ?? m.fallbackModels[0] ?? '') : (m.fallbackModels[0] ?? '');
    setModel(nextModel);
    setProfileName(defaultProfileName(next));
    setIcon(m.defaultIcon);
    setColor(m.defaultColor);
    setError(null);
  };

  const chooseKindAndContinue = (next: PublicConnectionKind) => {
    if (isBusy || submittingRef.current) return;
    applyKind(next);
    setStep('connect');
  };

  const goBackToChoose = () => {
    if (isBusy || submittingRef.current) return;
    setError(null);
    setStep('choose');
  };

  // Arrow-key navigation across provider tiles on Step 1 without prematurely advancing.
  const onProviderGridKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const focusedIdx = PROVIDER_UI_LIST.findIndex((p) => tileRefs.current[p.kind] === document.activeElement);
    const idx = focusedIdx >= 0 ? focusedIdx : PROVIDER_UI_LIST.findIndex((p) => p.kind === kind);
    if (idx < 0) return;
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      nextIdx = (idx + 1) % PROVIDER_UI_LIST.length;
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      nextIdx = (idx - 1 + PROVIDER_UI_LIST.length) % PROVIDER_UI_LIST.length;
    } else if (e.key === 'Home') {
      nextIdx = 0;
    } else if (e.key === 'End') {
      nextIdx = PROVIDER_UI_LIST.length - 1;
    }
    if (nextIdx === null) return;
    e.preventDefault();
    const nextKind = PROVIDER_UI_LIST[nextIdx]!.kind;
    applyKind(nextKind);
    tileRefs.current[nextKind]?.focus();
  };

  const submit = async (anyway = false) => {
    if (isBusy || submittingRef.current) return;
    const label = kind === 'ollama' ? 'Ollama Local' : meta.name;
    if (!createdConn) {
      const err = validateConnectionDraft({
        label,
        kind,
        key: apiKey,
        baseUrl:
          meta.baseUrlMode !== 'none'
            ? baseUrl || (meta.baseUrlMode === 'required' ? meta.defaultBaseUrl || '' : '')
            : '',
        hasExistingKey: false,
      });
      if (err) {
        setError(err);
        return;
      }
    }
    const cleanModel = model.trim() || modelOptions[0] || '';
    if (!cleanModel) {
      setError('Choose or enter a model ID.');
      return;
    }
    submittingRef.current = true;
    setConnecting(true);
    setError(null);
    setCheckFailed(null);
    try {
      let connection = createdConn;
      if (!connection) {
        const resolvedUrl =
          meta.baseUrlMode === 'none'
            ? undefined
            : baseUrl.trim() || (meta.baseUrlMode === 'required' ? meta.defaultBaseUrl : undefined);
        const added = await store.addConnection({
          kind,
          label,
          ...(resolvedUrl ? { baseUrl: resolvedUrl } : {}),
          key: apiKey.trim() || null,
        });
        connection = added;
      }
      if (!anyway && !connection.check?.ok) {
        const made = connection;
        connection = await store.checkConnection(made.id).catch(() => made);
        setCreatedConn(connection);
        // A local server can simply be off right now; a key that was turned down is worth a look first.
        if (meta.requiresKey && connection.check && !connection.check.ok) {
          setCheckFailed(connection.check.detail);
          return;
        }
      }
      const profile = await store.addProfile({
        name: (profileName.trim() || defaultProfileName(kind)).slice(0, 40),
        connectionId: connection.id,
        model: cleanModel,
        icon,
        color,
        effort: null,
      });
      setCreatedConn(null);
      onComplete({ connection, profile });
    } catch (ex) {
      if (mountedRef.current) setError(ex instanceof Error ? ex.message : String(ex));
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setConnecting(false);
    }
  };

  const cliSummaryBadge = probe.loading
    ? { tone: '', text: 'Checking...' }
    : probe.failed
      ? { tone: 'warn', text: 'Status unavailable' }
      : readyClis.length > 0
        ? { tone: 'ok', text: `${readyClis.length} ready` }
        : unverifiedClis.length > 0
          ? { tone: 'warn', text: 'Sign-in unverified' }
          : needsSignInClis.length > 0
            ? { tone: 'warn', text: 'Sign in needed' }
            : { tone: '', text: 'None detected' };

  const tileMetaFor = (p: (typeof PROVIDER_UI_LIST)[number]): { text: string; ok?: boolean } => {
    if (p.kind !== 'ollama') {
      return { text: p.baseUrlMode === 'required' ? 'Server URL and key' : 'API key' };
    }
    if (probe.loading) return { text: 'Local server' };
    if (probe.ollamaState === 'running') {
      const n = probe.ollamaModels.length;
      return { text: `Local: ${n} ${n === 1 ? 'model' : 'models'} ready`, ok: true };
    }
    if (probe.ollamaState === 'no-models') return { text: 'Local: pull a model' };
    if (probe.ollamaState === 'installed') return { text: 'Local: not running' };
    return { text: 'Local: not running' };
  };

  const step2StatusPill = (): { tone: '' | 'ok' | 'warn' | 'danger'; text: string } => {
    if (connecting) return { tone: '', text: 'Checking connection...' };
    if (checkFailed) return { tone: 'danger', text: 'Key check failed' };
    if (kind === 'ollama') {
      if (probe.loading) return { tone: '', text: 'Checking Ollama...' };
      if (probe.ollamaState === 'running') {
        const n = probe.ollamaModels.length;
        return { tone: 'ok', text: `Running locally (${n} ${n === 1 ? 'model' : 'models'})` };
      }
      if (probe.ollamaState === 'no-models') return { tone: 'warn', text: 'Running, no models pulled' };
      if (probe.ollamaState === 'installed') return { tone: 'warn', text: 'Installed, not running' };
      return { tone: 'warn', text: 'Not running locally' };
    }
    return { tone: '', text: apiKey.trim() ? 'Ready to verify' : 'Not verified yet' };
  };

  const resolvedProfileName = profileName.trim() || defaultProfileName(kind);
  const submitLabel = connecting
    ? 'Checking connection...'
    : kind === 'ollama' && probe.ollamaState !== 'running'
      ? 'Save setup and open chat'
      : 'Connect and start chatting';
  const statusPill = step2StatusPill();

  return (
    <div
      className="onboard-shell fr18"
      data-testid="first-run-onboarding"
      data-step={step}
      onKeyDown={(e) => {
        if (step === 'connect' && e.altKey && e.key === 'ArrowLeft') {
          e.preventDefault();
          goBackToChoose();
        }
      }}
    >
      <div className="visually-hidden" role="status" aria-live="polite">
        {announcement}
      </div>

      <div className="onboard-card panel">
        <div className="onboard-head">
          <div className="onboard-brand">
            <BrandMark size={22} />
            <span>Nightport</span>
            {store.edition !== null && (
              <span className="pub-badge">{store.edition === 'public' ? 'Public Edition' : 'Quick Setup'}</span>
            )}
          </div>
          <div className="fr18-head-end">
            <span className="fr18-step-count" data-testid="onboard-step-count">
              {step === 'choose' ? 'Step 1 of 2' : 'Step 2 of 2'}
            </span>
            {onDismiss && (
              <button
                type="button"
                className="icon-btn"
                aria-label="Close setup"
                disabled={isBusy}
                onClick={() => void dismiss()}
                data-testid="onboarding-close"
              >
                <Icon name="x" size={16} />
              </button>
            )}
          </div>
        </div>

        <nav className="fr18-stepper" aria-label="Setup steps" data-testid="onboard-stepper">
          {step === 'connect' ? (
            <button
              type="button"
              className="fr18-step-pill done"
              onClick={goBackToChoose}
              data-testid="onboard-step-choose"
            >
              <span className="fr18-step-num" aria-hidden="true">
                1
              </span>
              <span>Choose AI</span>
            </button>
          ) : (
            <span className="fr18-step-pill active" aria-current="step" data-testid="onboard-step-choose">
              <span className="fr18-step-num" aria-hidden="true">
                1
              </span>
              <span>Choose AI</span>
            </span>
          )}
          <span
            className={`fr18-step-pill${step === 'connect' ? ' active' : ''}`}
            aria-current={step === 'connect' ? 'step' : undefined}
            data-testid="onboard-step-connect"
          >
            <span className="fr18-step-num" aria-hidden="true">
              2
            </span>
            <span>Connect and chat</span>
          </span>
        </nav>

        {step === 'choose' ? (
          <>
            <div className="onboard-intro">
              <h1>Set up your first chat</h1>
              <p>Pick one AI to start. You can add or switch AIs anytime in Settings.</p>
            </div>

            {readyClis.length > 0 && (
              <div className="fr18-ready-banner" data-testid="onboard-ready-cli-banner">
                <div className="fr18-ready-copy">
                  <span className="fr18-ready-title">
                    <Icon name="check" size={14} />
                    Already ready: {readyClis.map((c) => c.name).join(', ')}
                  </span>
                  <span className="fr18-ready-sub">
                    {onUseCli
                      ? 'Start a chat with a signed-in tool now, or pick an API provider below.'
                      : 'Close setup, then click New chat and choose your signed-in tool, or add an API key below.'}
                  </span>
                </div>
                {onUseCli ? (
                  <div className="fr18-ready-actions">
                    {readyClis.map((cli) => (
                      <button
                        key={cli.id}
                        type="button"
                        className="secondary small"
                        disabled={isBusy}
                        onClick={() => void startWithReadyCli(cli.id)}
                        data-testid={`onboard-use-ready-cli-${cli.id}`}
                      >
                        {startingCli === cli.id ? `Starting ${cli.name}...` : `Start chat with ${cli.name}`}
                      </button>
                    ))}
                  </div>
                ) : (
                  onDismiss && (
                    <button
                      type="button"
                      className="secondary small"
                      disabled={isBusy}
                      onClick={() => void dismiss()}
                      data-testid="onboard-close-ready-cli"
                    >
                      Close setup
                    </button>
                  )
                )}
              </div>
            )}

            {error && (
              <p className="pub-error" role="alert" data-testid="onboard-error">
                {rec.text(error)}
              </p>
            )}

            <details className="fr18-cli-details" data-testid="onboard-local-status">
              <summary className="fr18-cli-summary" data-testid="onboard-cli-note">
                <span className="fr18-cli-summary-left">
                  <Icon name="chevronRight" size={14} className="fr18-chevron" />
                  <span>Already use Claude Code, Codex or Antigravity CLI?</span>
                </span>
                <span className={`fr18-pill${cliSummaryBadge.tone ? ` ${cliSummaryBadge.tone}` : ''}`}>
                  <span className="fr18-pill-dot" aria-hidden="true" />
                  {cliSummaryBadge.text}
                </span>
              </summary>
              <div className="fr18-cli-body">
                <ul className="fr18-cli-list">
                  {probe.clis.map((cli) => (
                    <li key={cli.id} className="fr18-cli-row" data-testid={`onboard-local-cli-${cli.id}`}>
                      <span className="fr18-cli-row-name">{cli.name}</span>
                      <span className="fr18-cli-row-detail">{rec.text(cli.detail)}</span>
                      <span
                        className={`fr18-pill${
                          cli.state === 'ready'
                            ? ' ok'
                            : cli.state === 'unverified' || cli.state === 'needs-sign-in'
                              ? ' warn'
                              : ''
                        }`}
                      >
                        <span className="fr18-pill-dot" aria-hidden="true" />
                        {cli.state === 'ready'
                          ? 'Ready'
                          : cli.state === 'unverified'
                            ? 'Sign-in unverified'
                            : cli.state === 'needs-sign-in'
                              ? 'Sign in needed'
                              : 'Not installed'}
                      </span>
                    </li>
                  ))}
                  <li className="fr18-cli-row" data-testid="onboard-local-cli-ollama">
                    <span className="fr18-cli-row-name">Ollama (local)</span>
                    <span className="fr18-cli-row-detail">{rec.text(probe.ollamaDetail)}</span>
                    <span
                      className={`fr18-pill${
                        probe.ollamaState === 'running'
                          ? ' ok'
                          : probe.ollamaState === 'no-models' || probe.ollamaState === 'installed'
                            ? ' warn'
                            : ''
                      }`}
                    >
                      <span className="fr18-pill-dot" aria-hidden="true" />
                      {probe.ollamaState === 'running'
                        ? 'Running'
                        : probe.ollamaState === 'no-models'
                          ? 'No models'
                          : 'Not running'}
                    </span>
                  </li>
                </ul>
                <div className="fr18-cli-foot">
                  <p className="fr18-cli-note">
                    Sign in to an installed tool, then check again here or open Settings, AIs and accounts.
                  </p>
                  <button
                    type="button"
                    className="secondary small"
                    disabled={probe.loading || isBusy}
                    onClick={() => {
                      setError(null);
                      void runProbe(true);
                    }}
                    data-testid="onboard-recheck-local"
                  >
                    <Icon name="refresh" size={13} />
                    {probe.loading ? 'Checking...' : 'Check again'}
                  </button>
                </div>
              </div>
            </details>

            <div className="pub-field">
              <div className="fr18-section-head">
                <span className="fr18-section-label">Choose an AI provider</span>
                <span className="fr18-section-hint">Click one to continue</span>
              </div>
              <div
                className="onboard-provider-grid"
                role="group"
                aria-label="Choose a provider"
                onKeyDown={onProviderGridKeyDown}
                data-testid="onboard-provider-grid"
              >
                {PROVIDER_UI_LIST.map((p) => {
                  const selected = kind === p.kind;
                  const sub = tileMetaFor(p);
                  return (
                    <button
                      key={p.kind}
                      ref={(el) => {
                        tileRefs.current[p.kind] = el;
                      }}
                      type="button"
                      className={`pub-provider-tile${selected ? ' selected' : ''}`}
                      aria-pressed={selected}
                      disabled={isBusy}
                      onClick={() => chooseKindAndContinue(p.kind)}
                      data-testid={`onboard-provider-${p.kind}`}
                    >
                      <span className="fr18-tile-main">
                        <span className="pub-provider-tile-name">{p.shortName}</span>
                        <span className={`pub-provider-tile-meta${sub.ok ? ' is-ok' : ''}`}>{sub.text}</span>
                      </span>
                      <Icon name="chevronRight" size={15} className="fr18-tile-arrow" />
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="onboard-foot">
              <div className="onboard-foot-note">
                <Icon name="info" size={14} />
                <span>You can skip now and return anytime in Settings, AIs and accounts.</span>
              </div>
              <div className="onboard-foot-actions">
                {onDismiss && (
                  <button
                    type="button"
                    className="secondary fr18-skip-btn"
                    disabled={isBusy}
                    onClick={() => void dismiss()}
                    data-testid="onboard-skip-btn"
                  >
                    Skip for now
                  </button>
                )}
                <button
                  type="button"
                  className="primary fr18-primary-cta"
                  disabled={isBusy}
                  onClick={() => chooseKindAndContinue(kind)}
                  data-testid="onboard-next-btn"
                >
                  Continue with {meta.shortName}
                  <Icon name="arrowRight" size={14} />
                </button>
              </div>
            </div>
          </>
        ) : (
          <form
            className="onboard-form"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <div className="fr18-step2-bar">
              <button
                type="button"
                className="ghost small"
                disabled={connecting}
                onClick={goBackToChoose}
                data-testid="onboard-back-btn"
              >
                <Icon name="chevronLeft" size={14} />
                Change AI
              </button>
              <span
                className={`fr18-pill${statusPill.tone ? ` ${statusPill.tone}` : ''}`}
                data-testid="onboard-step2-status"
              >
                <span className="fr18-pill-dot" aria-hidden="true" />
                {statusPill.text}
              </span>
            </div>

            <div className="onboard-intro">
              <h1>{meta.requiresKey ? `Connect ${meta.shortName}` : 'Connect local Ollama'}</h1>
              <p>
                {meta.requiresKey
                  ? `Paste your ${meta.shortName} key below. Nightport checks it and opens your first chat.`
                  : 'Use models on this computer with no API key. Nightport opens your first chat next.'}
              </p>
            </div>

            <div className="onboard-step-box">
              {kind === 'ollama' && (
                <div
                  className={`fr18-local-notice${
                    probe.ollamaState === 'running' ? ' ok' : probe.loading ? '' : ' warn'
                  }`}
                  data-testid="onboard-ollama-status"
                >
                  <span className="fr18-local-notice-text">
                    {probe.loading
                      ? 'Checking whether Ollama is running on this computer...'
                      : probe.ollamaState === 'running'
                        ? rec.text(probe.ollamaDetail)
                        : probe.ollamaState === 'no-models'
                          ? 'Ollama is running, but no models are installed yet. Run "ollama pull <model>" in a terminal, then check again.'
                          : `Ollama is not running at ${baseUrl || meta.defaultBaseUrl}. You can save this setup now and start Ollama before sending your first message.`}
                  </span>
                  <button
                    type="button"
                    className="secondary small"
                    disabled={probe.loading || connecting}
                    onClick={() => void runProbe(true)}
                    data-testid="onboard-recheck-ollama"
                  >
                    <Icon name="refresh" size={13} />
                    {probe.loading ? 'Checking...' : 'Check again'}
                  </button>
                </div>
              )}

              {meta.baseUrlMode !== 'none' && (
                <div className="pub-field">
                  <label className="pub-label" htmlFor={`${baseId}-url`}>
                    Server URL{meta.baseUrlMode === 'optional' ? ' (optional proxy)' : ''}
                  </label>
                  <input
                    ref={urlInputRef}
                    id={`${baseId}-url`}
                    type="url"
                    className="text-input mono"
                    value={baseUrl}
                    placeholder={meta.defaultBaseUrl ?? 'https://api.openai.com/v1'}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDraftUrls((cur) => ({ ...cur, [kind]: val }));
                      dropCreated();
                      setError(null);
                    }}
                    data-testid="onboard-url-input"
                  />
                </div>
              )}

              {meta.requiresKey && (
                <div className="pub-field">
                  <label className="pub-label" htmlFor={`${baseId}-key`}>
                    API key
                  </label>
                  <div className="pub-secret-row">
                    <input
                      ref={keyInputRef}
                      id={`${baseId}-key`}
                      type={showKey ? 'text' : 'password'}
                      className="text-input mono"
                      value={apiKey}
                      autoComplete="off"
                      spellCheck={false}
                      placeholder={meta.keyPlaceholder}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDraftKeys((cur) => ({ ...cur, [kind]: val }));
                        dropCreated();
                        setError(null);
                      }}
                      data-testid="onboard-key-input"
                    />
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => setShowKey((v) => !v)}
                      aria-pressed={showKey}
                      data-testid="onboard-toggle-key"
                    >
                      <Icon name="eye" size={14} />
                      {showKey ? 'Hide' : 'Show'}
                    </button>
                  </div>
                </div>
              )}

              {meta.keyHint && <p className="pub-hint">{meta.keyHint}</p>}
            </div>

            <div className="onboard-step-box fr18-customize-box">
              <details>
                <summary className="fr18-customize-summary" data-testid="onboard-customize">
                  <span className="fr18-cli-summary-left">
                    <Icon name="chevronRight" size={14} className="fr18-chevron" />
                    <span>Change model or profile ({model})</span>
                  </span>
                </summary>
                <div className="fr18-customize-body">
                  <div className="pub-label-row">
                    <span className="pub-label">Your profile</span>
                    <ProfileChip
                      profile={{
                        name: resolvedProfileName,
                        model: model || modelOptions[0]!,
                        icon,
                        color,
                      }}
                      compact
                    />
                  </div>

                  <div className="pub-form-grid">
                    <div className="pub-field">
                      <label className="pub-label" htmlFor={`${baseId}-model`}>
                        Default model
                      </label>
                      <Select
                        id={`${baseId}-model`}
                        className="select mono"
                        value={model}
                        onChange={(e) => {
                          userPickedModelRef.current = true;
                          setModel(e.target.value);
                        }}
                        data-testid="onboard-model-select"
                      >
                        {modelOptions.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </Select>
                    </div>

                    <div className="pub-field">
                      <label className="pub-label" htmlFor={`${baseId}-pname`}>
                        Profile name
                      </label>
                      <input
                        id={`${baseId}-pname`}
                        type="text"
                        maxLength={40}
                        className="text-input"
                        value={profileName}
                        onChange={(e) => {
                          userNamedProfileRef.current = true;
                          setProfileName(e.target.value);
                        }}
                        data-testid="onboard-profile-name"
                      />
                    </div>
                  </div>

                  <div className="onboard-mini-pickers">
                    <div className="onboard-mini-group" role="group" aria-label="Choose shape">
                      {PROFILE_ICON_LIST.slice(0, 6).map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          className={`pub-icon-btn sm${icon === item.id ? ' selected' : ''}`}
                          aria-label={item.label}
                          aria-pressed={icon === item.id}
                          title={item.label}
                          onClick={() => setIcon(item.id)}
                        >
                          <ProfileGlyph icon={item.id} color={color} size={13} />
                        </button>
                      ))}
                    </div>
                    <div className="onboard-mini-group" role="group" aria-label="Choose color">
                      {PROFILE_COLORS.slice(0, 6).map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          className={`pub-color-btn sm${color.toLowerCase() === hex.toLowerCase() ? ' selected' : ''}`}
                          aria-label={labelForColor(hex)}
                          aria-pressed={color.toLowerCase() === hex.toLowerCase()}
                          title={labelForColor(hex)}
                          onClick={() => setColor(hex)}
                        >
                          <span className="pub-color-dot" style={{ backgroundColor: hex }} aria-hidden="true" />
                        </button>
                      ))}
                      <span className="pub-picker-readout">{labelForColor(color)}</span>
                    </div>
                  </div>
                </div>
              </details>
            </div>

            {error && (
              <p className="pub-error" role="alert" data-testid="onboard-error">
                {rec.text(error)}
              </p>
            )}

            {checkFailed && (
              <div className="onboard-check-failed" role="alert" data-testid="onboard-check-failed">
                <p>
                  {meta.shortName} could not be verified with this key: {rec.text(checkFailed.replace(/[.\s]+$/, ''))}.
                  Check the key and try again, or continue if you know it is right.
                </p>
                <button
                  type="button"
                  className="secondary small"
                  disabled={connecting}
                  onClick={() => void submit(true)}
                  data-testid="onboard-anyway"
                >
                  Continue anyway
                </button>
              </div>
            )}

            <div className="onboard-foot">
              <div className="onboard-foot-note" data-testid="onboard-next-preview">
                <Icon name="shield" size={14} />
                <span>
                  {meta.requiresKey
                    ? `Your key is stored encrypted on this device. Next, Nightport opens your first chat with ${resolvedProfileName}.`
                    : probe.ollamaState === 'running'
                      ? `Runs locally on this computer. Next, Nightport opens your first chat with ${resolvedProfileName}.`
                      : `Saved locally for when Ollama starts. Next, Nightport opens your first chat with ${resolvedProfileName}.`}
                </span>
              </div>
              <div className="onboard-foot-actions">
                {onDismiss && (
                  <button
                    type="button"
                    className="secondary fr18-skip-btn"
                    onClick={() => void dismiss()}
                    data-testid="onboard-skip-btn"
                  >
                    Skip for now
                  </button>
                )}
                <button
                  ref={submitBtnRef}
                  type="submit"
                  className="primary fr18-primary-cta"
                  disabled={connecting}
                  data-testid="onboard-submit-btn"
                >
                  {submitLabel}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
