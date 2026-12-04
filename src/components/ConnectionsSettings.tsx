import { useEffect, useId, useState } from 'react';
import { isRemote } from '../remote/bridge';
import { CONNECTION_KIND_NAMES, type Connection, type PublicConnectionKind } from '../../electron/shared/profiles';
import { isPublicConnectionKind, PROVIDER_UI_BY_KIND, PROVIDER_UI_LIST, shortKindLabel } from '../public-ui/catalog';
import {
  profilesUsingConnection,
  validateConnectionDraft,
  type ConnectionDraft,
  type ProfilesStoreValue,
} from '../public-ui/profilesStore';
import { Icon } from './Icon';

function emptyDraft(kind: PublicConnectionKind = 'gemini'): ConnectionDraft {
  const meta = PROVIDER_UI_BY_KIND[kind];
  return {
    label: meta.name,
    kind,
    key: '',
    baseUrl: meta.defaultBaseUrl ?? '',
    hasExistingKey: false,
    clearKey: false,
  };
}

function draftFromConnection(conn: Connection): ConnectionDraft {
  if (!isPublicConnectionKind(conn.kind)) {
    return {
      label: conn.label,
      kind: conn.kind,
      key: '',
      baseUrl: '',
      hasExistingKey: false,
      clearKey: false,
    };
  }
  const meta = PROVIDER_UI_BY_KIND[conn.kind];
  return {
    label: conn.label,
    kind: conn.kind,
    key: '',
    baseUrl: conn.baseUrl ?? (meta.baseUrlMode === 'required' ? (meta.defaultBaseUrl ?? '') : ''),
    hasExistingKey: conn.hasKey,
    clearKey: false,
  };
}

function formatCheckTime(ts: number): string {
  const diffMin = Math.max(0, Math.round((Date.now() - ts) / 60_000));
  if (diffMin < 1) return 'Checked just now';
  if (diffMin === 1) return 'Checked 1 min ago';
  if (diffMin < 60) return `Checked ${diffMin} min ago`;
  const hrs = Math.round(diffMin / 60);
  return `Checked ${hrs} hr ago`;
}

export function ConnectionsSettings({
  store,
  onOpenOnboarding,
}: {
  store: ProfilesStoreValue;
  onOpenOnboarding(): void;
}) {
  const { connections, profiles, pauseFocusRefresh } = store;
  const [editingId, setEditingId] = useState<string | 'new' | null>(null);
  const [draft, setDraft] = useState<ConnectionDraft>(() => emptyDraft('gemini'));
  const [showKey, setShowKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const baseId = useId();

  useEffect(() => {
    if (!editingId) return;
    return pauseFocusRefresh();
  }, [editingId, pauseFocusRefresh]);

  const closeEditor = () => {
    setEditingId(null);
    setDraft(emptyDraft('gemini'));
    setError(null);
    setShowKey(false);
  };

  useEffect(() => {
    if (!editingId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeEditor();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editingId]);

  const openNew = () => {
    setEditingId('new');
    setDraft(emptyDraft('gemini'));
    setShowKey(false);
    setError(null);
    setConfirmRemoveId(null);
  };

  const openEdit = (conn: Connection) => {
    setEditingId(conn.id);
    setDraft(draftFromConnection(conn));
    setShowKey(false);
    setError(null);
    setConfirmRemoveId(null);
  };

  const selectKind = (kind: PublicConnectionKind) => {
    const prevName = isPublicConnectionKind(draft.kind) ? PROVIDER_UI_BY_KIND[draft.kind].name : '';
    const nextMeta = PROVIDER_UI_BY_KIND[kind];
    const shouldRename = editingId === 'new' && (!draft.label.trim() || draft.label === prevName);
    setDraft((d) => ({
      ...d,
      kind,
      label: shouldRename ? nextMeta.name : d.label,
      baseUrl: nextMeta.baseUrlMode === 'required' ? (nextMeta.defaultBaseUrl ?? '') : '',
    }));
    setError(null);
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const err = validateConnectionDraft(draft);
    if (err) {
      setError(err);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      if (!isPublicConnectionKind(draft.kind)) {
        // Private subscription connection: only label is editable; never send baseUrl or key.
        if (editingId && editingId !== 'new') {
          await store.updateConnection(editingId, { label: draft.label.trim() });
          setNotice(`Updated "${draft.label.trim()}".`);
        }
        closeEditor();
        return;
      }

      const meta = PROVIDER_UI_BY_KIND[draft.kind];
      const baseUrl =
        meta.baseUrlMode === 'none'
          ? null
          : draft.baseUrl.trim() || (meta.baseUrlMode === 'required' ? (meta.defaultBaseUrl ?? null) : null);

      if (editingId === 'new') {
        const created = await store.addConnection({
          kind: draft.kind,
          label: draft.label.trim(),
          ...(baseUrl !== null ? { baseUrl } : {}),
          key: draft.key.trim() || null,
        });
        setNotice(`Saved "${created.label}" to encrypted storage.`);
      } else if (editingId) {
        const keyPatch = draft.clearKey ? null : draft.key.trim() ? draft.key.trim() : undefined;
        await store.updateConnection(editingId, {
          label: draft.label.trim(),
          ...(meta.baseUrlMode !== 'none' ? { baseUrl } : {}),
          ...(keyPatch !== undefined ? { key: keyPatch } : {}),
        });
        setNotice(`Updated "${draft.label.trim()}".`);
      }
      closeEditor();
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : String(ex));
    } finally {
      setSaving(false);
    }
  };

  const runCheck = async (conn: Connection) => {
    setCheckingId(conn.id);
    setError(null);
    try {
      const updated = await store.checkConnection(conn.id);
      if (updated.check?.ok) {
        setNotice(`"${updated.label}": ${updated.check.detail}`);
      }
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : String(ex));
    } finally {
      setCheckingId(null);
    }
  };

  const confirmRemove = async (conn: Connection) => {
    setError(null);
    try {
      await store.removeConnection(conn.id);
      setConfirmRemoveId(null);
      setNotice(`Removed "${conn.label}".`);
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : String(ex));
    }
  };

  const providerMeta = isPublicConnectionKind(draft.kind) ? PROVIDER_UI_BY_KIND[draft.kind] : null;
  const isPublicDraft = providerMeta !== null;

  return (
    <div className="pub-stack" data-testid="connections-section">
      <div className="pub-section-head">
        <div>
          <p className="muted">
            Add API keys or local Ollama endpoints. Add more than one key per provider (for example two Gemini keys) and
            assign them to separate model profiles.
          </p>
        </div>
        {!isRemote && (
          <div className="pub-head-actions">
            <button
              type="button"
              className="secondary"
              onClick={onOpenOnboarding}
              data-testid="open-onboarding-preview"
            >
              First-run setup
            </button>
            <button type="button" className="primary" onClick={openNew} data-testid="add-connection-btn">
              <Icon name="plus" size={14} />
              Add connection
            </button>
          </div>
        )}
      </div>

      <div className="pub-disclosure">
        <Icon name="shield" size={15} />
        <span>
          API keys are encrypted with your operating system's secure storage (DPAPI on Windows, the macOS Keychain, or
          libsecret on Linux). Keys stay on this device and are not synced to other devices.
        </span>
      </div>

      {notice && (
        <div className="pub-inline-notice" role="status">
          <Icon name="check" size={14} />
          <span>{notice}</span>
          <button type="button" className="icon-btn" aria-label="Dismiss notice" onClick={() => setNotice(null)}>
            <Icon name="x" size={13} />
          </button>
        </div>
      )}

      {error && !editingId && (
        <p className="pub-error" role="alert">
          {error}
        </p>
      )}

      {editingId && (
        <form className="pub-editor panel" onSubmit={(e) => void save(e)} data-testid="connection-editor">
          <div className="pub-editor-head">
            <h3>{editingId === 'new' ? 'New connection' : 'Edit connection'}</h3>
            <button type="button" className="icon-btn" aria-label="Close editor" onClick={closeEditor}>
              <Icon name="x" size={15} />
            </button>
          </div>

          {isPublicDraft && providerMeta ? (
            <>
              <div className="pub-field">
                <span className="pub-label">Provider</span>
                <div className="pub-provider-grid" role="group" aria-label="Choose provider">
                  {PROVIDER_UI_LIST.map((p) => {
                    const selected = draft.kind === p.kind;
                    return (
                      <button
                        key={p.kind}
                        type="button"
                        className={`pub-provider-tile${selected ? ' selected' : ''}`}
                        aria-pressed={selected}
                        disabled={editingId !== 'new'}
                        onClick={() => selectKind(p.kind)}
                        data-testid={`conn-provider-${p.kind}`}
                      >
                        <span className="pub-provider-tile-name">{p.shortName}</span>
                        <span className="pub-provider-tile-meta">{p.requiresKey ? 'API key' : 'Local URL'}</span>
                      </button>
                    );
                  })}
                </div>
                <p className="pub-hint">{providerMeta.summary}</p>
              </div>

              <div className="pub-form-grid">
                <div className="pub-field">
                  <label className="pub-label" htmlFor={`${baseId}-name`}>
                    Connection name
                  </label>
                  <input
                    id={`${baseId}-name`}
                    type="text"
                    maxLength={60}
                    className="text-input"
                    value={draft.label}
                    placeholder="For example Gemini Personal"
                    onChange={(e) => {
                      setDraft((d) => ({ ...d, label: e.target.value }));
                      setError(null);
                    }}
                    data-testid="conn-name-input"
                  />
                </div>

                {providerMeta.baseUrlMode !== 'none' && (
                  <div className="pub-field">
                    <label className="pub-label" htmlFor={`${baseId}-url`}>
                      Base URL{providerMeta.baseUrlMode === 'optional' ? ' (optional proxy)' : ''}
                    </label>
                    <input
                      id={`${baseId}-url`}
                      type="url"
                      className="text-input mono"
                      value={draft.baseUrl}
                      placeholder={providerMeta.defaultBaseUrl ?? 'https://api.openai.com/v1'}
                      onChange={(e) => {
                        setDraft((d) => ({ ...d, baseUrl: e.target.value }));
                        setError(null);
                      }}
                      data-testid="conn-url-input"
                    />
                  </div>
                )}
              </div>

              {providerMeta.requiresKey && (
                <div className="pub-field">
                  <div className="pub-label-row">
                    <label className="pub-label" htmlFor={`${baseId}-key`}>
                      API key{draft.hasExistingKey ? ' (leave blank to keep saved key)' : ''}
                    </label>
                    {editingId !== 'new' && draft.hasExistingKey && (
                      <button
                        type="button"
                        className="pub-link-btn"
                        onClick={() => setDraft((d) => ({ ...d, clearKey: !d.clearKey, key: '' }))}
                      >
                        {draft.clearKey ? 'Keep saved key' : 'Clear stored key'}
                      </button>
                    )}
                  </div>
                  <div className="pub-secret-row">
                    <input
                      id={`${baseId}-key`}
                      type={showKey ? 'text' : 'password'}
                      className="text-input mono"
                      value={draft.key}
                      disabled={Boolean(draft.clearKey)}
                      autoComplete="off"
                      spellCheck={false}
                      placeholder={
                        draft.clearKey
                          ? 'Stored key will be removed on save'
                          : draft.hasExistingKey
                            ? 'Stored in encrypted keychain'
                            : providerMeta.keyPlaceholder
                      }
                      onChange={(e) => {
                        setDraft((d) => ({ ...d, key: e.target.value, clearKey: false }));
                        setError(null);
                      }}
                      data-testid="conn-key-input"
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
                  {providerMeta.keyHint && <p className="pub-hint">{providerMeta.keyHint}</p>}
                </div>
              )}

              {!providerMeta.requiresKey && providerMeta.keyHint && <p className="pub-hint">{providerMeta.keyHint}</p>}
            </>
          ) : (
            <div className="pub-field">
              <p className="pub-hint">
                Subscription connection ({CONNECTION_KIND_NAMES[draft.kind]}). Credentials are managed by the CLI
                sign-in.
              </p>
              <label className="pub-label" htmlFor={`${baseId}-name`}>
                Connection name
              </label>
              <input
                id={`${baseId}-name`}
                type="text"
                maxLength={60}
                className="text-input"
                value={draft.label}
                onChange={(e) => {
                  setDraft((d) => ({ ...d, label: e.target.value }));
                  setError(null);
                }}
                data-testid="conn-name-input"
              />
            </div>
          )}

          {error && (
            <p className="pub-error" role="alert">
              {error}
            </p>
          )}

          <div className="pub-editor-foot">
            <button type="button" className="secondary" onClick={closeEditor}>
              Cancel
            </button>
            <button type="submit" className="primary" disabled={saving} data-testid="conn-save-btn">
              {saving ? 'Saving...' : editingId === 'new' ? 'Save connection' : 'Save changes'}
            </button>
          </div>
        </form>
      )}

      {connections.length === 0 ? (
        <div className="panel pub-empty">
          <p className="pub-empty-title">No connections yet</p>
          <p className="muted">
            Add an API key for Anthropic, OpenAI, Gemini, or an OpenAI-compatible host, or point Nightport at a local
            Ollama server.
          </p>
          {isRemote ? (
            <p className="muted">Connections are added on the PC.</p>
          ) : (
            <div className="row-actions">
              <button type="button" className="primary" onClick={onOpenOnboarding}>
                Run first-run setup
              </button>
              <button type="button" className="secondary" onClick={openNew}>
                Add connection manually
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="panel pub-list" data-testid="connections-list">
          {connections.map((conn) => {
            const usedBy = profilesUsingConnection(profiles, conn.id);
            const confirming = confirmRemoveId === conn.id;
            const checking = checkingId === conn.id;
            const statusKind = checking
              ? 'untested'
              : conn.check === null
                ? 'untested'
                : conn.check.ok
                  ? 'verified'
                  : 'error';
            const statusText = checking
              ? 'Checking...'
              : conn.check === null
                ? 'Not tested'
                : conn.check.ok
                  ? 'Ready'
                  : 'Needs attention';
            return (
              <div key={conn.id} className="pub-row" data-testid={`connection-row-${conn.id}`}>
                <div className="pub-row-main">
                  <div className="pub-row-title-line">
                    <span className="pub-row-title">{conn.label}</span>
                    <span className="pub-badge">{shortKindLabel(conn.kind)}</span>
                    <span className={`pub-status pub-status-${statusKind}`}>
                      <span className="pub-status-dot" aria-hidden="true" />
                      {statusText}
                    </span>
                  </div>
                  <div className="pub-row-meta">
                    {conn.hasKey && <span>Key stored in keychain</span>}
                    {conn.baseUrl && <span className="mono">{conn.baseUrl}</span>}
                    <span>
                      {usedBy.length === 0
                        ? 'Not used by a profile yet'
                        : usedBy.length === 1
                          ? 'Used by 1 profile'
                          : `Used by ${usedBy.length} profiles`}
                    </span>
                    {conn.check && <span>{formatCheckTime(conn.check.at)}</span>}
                  </div>
                  {conn.check && !conn.check.ok && <p className="pub-error">{conn.check.detail}</p>}
                  {conn.check && conn.check.ok && conn.check.detail && <p className="pub-hint">{conn.check.detail}</p>}
                  {confirming && (
                    <div className="pub-confirm-bar">
                      <span>
                        {usedBy.length > 0
                          ? `Cannot remove "${conn.label}" while used by: ${usedBy.map((p) => p.name).join(', ')}. Switch or remove those profiles first.`
                          : `Remove "${conn.label}" and delete its saved key from this device?`}
                      </span>
                      <div className="pub-confirm-actions">
                        <button type="button" className="secondary" onClick={() => setConfirmRemoveId(null)}>
                          {usedBy.length > 0 ? 'Close' : 'Cancel'}
                        </button>
                        {usedBy.length === 0 && (
                          <button type="button" className="danger" onClick={() => void confirmRemove(conn)}>
                            Remove
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
                <div className="pub-row-actions">
                  <button type="button" className="secondary" onClick={() => void runCheck(conn)} disabled={checking}>
                    <Icon name="refresh" size={13} />
                    Test
                  </button>
                  {!isRemote && (
                    <>
                      <button type="button" className="secondary" onClick={() => openEdit(conn)}>
                        Edit
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Remove ${conn.label}`}
                        onClick={() => setConfirmRemoveId(confirming ? null : conn.id)}
                      >
                        <Icon name="trash" size={14} />
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
