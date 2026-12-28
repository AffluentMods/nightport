import { useEffect, useId, useRef, useState } from 'react';
import {
  PROFILE_COLORS,
  type Connection,
  type ModelProfile,
  type ProfileIcon,
  type PublicConnectionKind,
} from '../../electron/shared/profiles';
import { labelForColor, PROFILE_ICON_LIST, PROVIDER_UI_BY_KIND, PROVIDER_UI_LIST } from '../public-ui/catalog';
import { validateConnectionDraft, type ProfilesStoreValue } from '../public-ui/profilesStore';
import { confirmDiscard } from './ConfirmDialog';
import { BrandMark, Icon } from './Icon';
import { ProfileChip, ProfileGlyph } from './ProfileGlyph';
import { Select } from './Select';

export function FirstRunOnboarding({
  store,
  onComplete,
  onDismiss,
}: {
  store: ProfilesStoreValue;
  onComplete(result: { connection: Connection; profile: ModelProfile }): void;
  onDismiss?(): void;
}) {
  const [kind, setKind] = useState<PublicConnectionKind>('gemini');
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState<string>(PROVIDER_UI_BY_KIND.gemini.fallbackModels[0]!);
  const [profileName, setProfileName] = useState('Gemini Main');
  const [icon, setIcon] = useState<ProfileIcon>(PROVIDER_UI_BY_KIND.gemini.defaultIcon);
  const [color, setColor] = useState<string>(PROVIDER_UI_BY_KIND.gemini.defaultColor);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // If addConnection succeeds and addProfile fails, retry reuses this connection instead of duplicating it.
  const [createdConn, setCreatedConn] = useState<Connection | null>(null);
  /** What the key check said, when it failed: the key may still be right (no internet), so I can go on. */
  const [checkFailed, setCheckFailed] = useState<string | null>(null);
  const baseId = useId();
  /** The connection made for a key I then changed is taken away again. */
  const dropCreated = () => {
    if (createdConn) void store.removeConnection(createdConn.id).catch(() => undefined);
    setCreatedConn(null);
    setCheckFailed(null);
  };

  useEffect(() => store.pauseFocusRefresh(), [store]);

  const asking = useRef(false);
  /** Leaving with a key pasted asks first: Escape alone must not lose it. */
  const dismiss = async () => {
    if (!onDismiss || connecting || asking.current) return;
    if (apiKey.trim()) {
      asking.current = true;
      const ok = await confirmDiscard('the key you pasted');
      asking.current = false;
      if (!ok) return;
    }
    dropCreated();
    onDismiss();
  };
  const leave = useRef(dismiss);
  leave.current = dismiss;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.stopPropagation();
      void leave.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const meta = PROVIDER_UI_BY_KIND[kind];

  const chooseKind = (next: PublicConnectionKind) => {
    const m = PROVIDER_UI_BY_KIND[next];
    setKind(next);
    setApiKey('');
    setShowKey(false);
    setBaseUrl(m.baseUrlMode === 'required' ? (m.defaultBaseUrl ?? '') : '');
    setModel(m.fallbackModels[0] ?? '');
    setProfileName(next === 'ollama' ? 'Local Model' : `${m.shortName} Main`);
    setIcon(m.defaultIcon);
    setColor(m.defaultColor);
    dropCreated();
    setError(null);
  };

  const submit = async (anyway = false) => {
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
    const cleanModel = model.trim() || meta.fallbackModels[0] || '';
    if (!cleanModel) {
      setError('Choose or enter a model ID.');
      return;
    }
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
        name: (profileName.trim() || `${meta.shortName} Main`).slice(0, 40),
        connectionId: connection.id,
        model: cleanModel,
        icon,
        color,
        effort: null,
      });
      setCreatedConn(null);
      onComplete({ connection, profile });
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : String(ex));
    } finally {
      setConnecting(false);
    }
  };

  return (
    <div className="onboard-shell" data-testid="first-run-onboarding">
      <div className="onboard-card panel">
        <div className="onboard-head">
          <div className="onboard-brand">
            <BrandMark size={24} />
            <span>Nightport</span>
            {store.edition !== null && (
              <span className="pub-badge">{store.edition === 'public' ? 'Public Edition' : 'Quick Setup'}</span>
            )}
          </div>
          {onDismiss && (
            <button
              type="button"
              className="icon-btn"
              aria-label="Close setup"
              onClick={() => void dismiss()}
              data-testid="onboarding-close"
            >
              <Icon name="x" size={16} />
            </button>
          )}
        </div>

        <div className="onboard-intro">
          <h1>Connect a model to start chatting</h1>
          <p className="muted">
            Paste one API key or point Nightport at a local Ollama server. You can add more keys, custom profiles, and
            crews anytime in Settings.
          </p>
          <p className="muted" data-testid="onboard-cli-note">
            Already use Claude Code, Codex or Google&apos;s Antigravity CLI? Nightport uses them with your own plan once
            they&apos;re installed and signed in, no key needed. Check them in Settings, AIs and accounts.
          </p>
        </div>

        <form
          className="onboard-form"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="pub-field">
            <span className="pub-label">1. Choose a provider</span>
            <div className="onboard-provider-grid" role="group" aria-label="Choose a provider">
              {PROVIDER_UI_LIST.map((p) => {
                const selected = kind === p.kind;
                return (
                  <button
                    key={p.kind}
                    type="button"
                    className={`pub-provider-tile${selected ? ' selected' : ''}`}
                    aria-pressed={selected}
                    onClick={() => chooseKind(p.kind)}
                    data-testid={`onboard-provider-${p.kind}`}
                  >
                    <span className="pub-provider-tile-name">{p.shortName}</span>
                    <span className="pub-provider-tile-meta">{p.requiresKey ? 'API key' : 'Local URL'}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="onboard-step-box">
            <span className="pub-label">
              2. {meta.requiresKey ? `Add your ${meta.shortName} key` : 'Connect Ollama'}
            </span>

            {meta.baseUrlMode !== 'none' && (
              <div className="pub-field">
                <label className="pub-label" htmlFor={`${baseId}-url`}>
                  Server URL{meta.baseUrlMode === 'optional' ? ' (optional proxy)' : ''}
                </label>
                <input
                  id={`${baseId}-url`}
                  type="url"
                  className="text-input mono"
                  value={baseUrl || (meta.baseUrlMode === 'required' ? (meta.defaultBaseUrl ?? '') : '')}
                  placeholder={meta.defaultBaseUrl ?? 'https://api.openai.com/v1'}
                  onChange={(e) => {
                    setBaseUrl(e.target.value);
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
                    id={`${baseId}-key`}
                    type={showKey ? 'text' : 'password'}
                    className="text-input mono"
                    value={apiKey}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={meta.keyPlaceholder}
                    onChange={(e) => {
                      setApiKey(e.target.value);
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
                  >
                    <Icon name="eye" size={14} />
                    {showKey ? 'Hide' : 'Show'}
                  </button>
                </div>
              </div>
            )}

            {meta.keyHint && <p className="pub-hint">{meta.keyHint}</p>}
          </div>

          <div className="onboard-step-box">
            <div className="pub-label-row">
              <span className="pub-label">3. Your first profile</span>
              <ProfileChip
                profile={{
                  name: profileName.trim() || `${meta.shortName} Main`,
                  model: model || meta.fallbackModels[0]!,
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
                  onChange={(e) => setModel(e.target.value)}
                  data-testid="onboard-model-select"
                >
                  {meta.fallbackModels.map((m) => (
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
                  onChange={(e) => setProfileName(e.target.value)}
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

          {error && (
            <p className="pub-error" role="alert">
              {error}
            </p>
          )}

          {checkFailed && (
            <div className="onboard-check-failed" role="alert" data-testid="onboard-check-failed">
              <p className="pub-error">
                {meta.shortName} couldn&apos;t be used with this key: {checkFailed.replace(/[.\s]+$/, '')}. Check the
                key and try again. If you know it is right, you can go on.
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
            <div className="onboard-foot-note">
              <Icon name="shield" size={14} />
              <span>Keys stay in encrypted storage on this device.</span>
            </div>
            <div className="onboard-foot-actions">
              {onDismiss && (
                <button type="button" className="secondary" onClick={() => void dismiss()}>
                  Skip for now
                </button>
              )}
              <button type="submit" className="primary" disabled={connecting} data-testid="onboard-submit-btn">
                {connecting ? 'Connecting...' : 'Connect and start chatting'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
