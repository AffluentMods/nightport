import { useEffect, useId, useMemo, useState } from 'react';
import {
  DEFAULT_ICON,
  isProfileColor,
  PROFILE_COLORS,
  type Connection,
  type ConnectionKind,
  type ModelProfile,
} from '../../electron/shared/profiles';
import type { CatalogModel } from '../../electron/shared/types';
import {
  isPublicConnectionKind,
  labelForColor,
  PROFILE_ICON_LIST,
  PROFILE_ICON_VISUALS,
  PROVIDER_UI_BY_KIND,
  shortKindLabel,
} from '../public-ui/catalog';
import {
  crewsUsingProfile,
  reorderList,
  validateProfileDraft,
  type ProfileDraft,
  type ProfilesStoreValue,
} from '../public-ui/profilesStore';
import { useFormEscape } from './useFormEscape';
import { Icon } from './Icon';
import { useLoadingPhase } from './loadingPhase';
import { ProfileChip, ProfileGlyph } from './ProfileGlyph';
import { Select } from './Select';

const EFFORT_CHOICES: readonly { value: ModelProfile['effort']; label: string }[] = [
  { value: null, label: 'Default' },
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
];

function fallbackModelsFor(conn: Connection | undefined): readonly string[] {
  if (!conn) return [];
  if (isPublicConnectionKind(conn.kind)) return PROVIDER_UI_BY_KIND[conn.kind].fallbackModels;
  return [];
}

function buildNewDraft(connections: readonly Connection[], existing: readonly ModelProfile[]): ProfileDraft {
  const conn = connections[0];
  const usedColors = new Set(existing.map((p) => p.color.toLowerCase()));
  const nextColor =
    PROFILE_COLORS.find((c) => !usedColors.has(c.toLowerCase())) ??
    (conn && isPublicConnectionKind(conn.kind) ? PROVIDER_UI_BY_KIND[conn.kind].defaultColor : PROFILE_COLORS[0]);
  const icon = conn ? DEFAULT_ICON[conn.kind] : 'spark';
  const fallback = fallbackModelsFor(conn);
  return {
    name: '',
    connectionId: conn?.id ?? '',
    model: fallback[0] ?? '',
    icon,
    color: nextColor,
    effort: null,
  };
}

function draftFromProfile(profile: ModelProfile): ProfileDraft {
  return {
    name: profile.name,
    connectionId: profile.connectionId,
    model: profile.model,
    icon: profile.icon,
    color: profile.color,
    effort: profile.effort,
  };
}

export function ProfileEditor({ store, onGoToConnections }: { store: ProfilesStoreValue; onGoToConnections(): void }) {
  const { connections, profiles, crews, connectionById, fetchConnectionModels, pauseFocusRefresh } = store;

  const [kindFilter, setKindFilter] = useState<'all' | ConnectionKind>('all');
  const [editingId, setEditingId] = useState<string | 'new' | null>(null);
  const [draft, setDraft] = useState<ProfileDraft>(() => buildNewDraft(connections, profiles));
  const [liveModels, setLiveModels] = useState<CatalogModel[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const modelsLoadPhase = useLoadingPhase(loadingModels);
  const [customModelMode, setCustomModelMode] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const baseId = useId();

  useEffect(() => {
    if (!editingId) return;
    return pauseFocusRefresh();
  }, [editingId, pauseFocusRefresh]);

  const closeEditor = () => {
    setEditingId(null);
    setError(null);
  };

  // The model fills itself in once the list is read, so it alone doesn't count as a change.
  useFormEscape(editingId, { ...draft, model: '' }, 'this profile', closeEditor);

  const kindCounts = useMemo(() => {
    const counts = new Map<ConnectionKind, number>();
    for (const p of profiles) {
      const c = connectionById.get(p.connectionId);
      if (!c) continue;
      counts.set(c.kind, (counts.get(c.kind) ?? 0) + 1);
    }
    return counts;
  }, [profiles, connectionById]);

  const visibleProfiles = useMemo(() => {
    if (kindFilter === 'all') return profiles;
    return profiles.filter((p) => connectionById.get(p.connectionId)?.kind === kindFilter);
  }, [profiles, connectionById, kindFilter]);

  const activeConn = connectionById.get(draft.connectionId);
  const fallbackModels = fallbackModelsFor(activeConn);

  const modelOptions = useMemo<CatalogModel[]>(() => {
    if (liveModels.length > 0) return liveModels;
    return fallbackModels.map((id) => ({ id, name: id }));
  }, [liveModels, fallbackModels]);

  // Fetch live models only when the editor opens or the chosen connection changes (stable callback, never on focus).
  useEffect(() => {
    if (!editingId || !draft.connectionId) {
      setLiveModels([]);
      return;
    }
    let alive = true;
    setLoadingModels(true);
    void fetchConnectionModels(draft.connectionId)
      .then((list) => {
        if (!alive) return;
        setLiveModels(list);
      })
      .catch(() => {
        if (!alive) return;
        setLiveModels([]);
      })
      .finally(() => {
        if (alive) setLoadingModels(false);
      });
    return () => {
      alive = false;
    };
  }, [editingId, draft.connectionId, fetchConnectionModels]);

  // Keep draft.model in sync with the visible select so Save never stores a different value than shown.
  useEffect(() => {
    if (!editingId || customModelMode || modelOptions.length === 0) return;
    if (modelOptions.some((m) => m.id === draft.model)) return;
    if (editingId === 'new') {
      setDraft((d) => ({ ...d, model: modelOptions[0]!.id }));
    } else if (draft.model.trim()) {
      // Editing an existing profile whose model isn't in the live list: show it in custom mode instead of hiding it.
      setCustomModelMode(true);
    } else {
      setDraft((d) => ({ ...d, model: modelOptions[0]!.id }));
    }
  }, [editingId, customModelMode, modelOptions, draft.model]);

  const openNew = () => {
    const d = buildNewDraft(connections, profiles);
    setEditingId('new');
    setDraft(d);
    setCustomModelMode(false);
    setError(null);
    setConfirmDeleteId(null);
  };

  const openEdit = (profile: ModelProfile) => {
    const conn = connectionById.get(profile.connectionId);
    const fb = fallbackModelsFor(conn);
    setEditingId(profile.id);
    setDraft(draftFromProfile(profile));
    setCustomModelMode(fb.length > 0 && !fb.includes(profile.model));
    setError(null);
    setConfirmDeleteId(null);
  };

  const onConnectionChange = (connectionId: string) => {
    const conn = connectionById.get(connectionId);
    const fb = fallbackModelsFor(conn);
    setDraft((d) => ({
      ...d,
      connectionId,
      model: fb.length > 0 && !fb.includes(d.model) ? fb[0]! : d.model,
      icon: editingId === 'new' && conn ? DEFAULT_ICON[conn.kind] : d.icon,
    }));
    setCustomModelMode(false);
    setError(null);
  };

  const toggleCustomModel = () => {
    if (customModelMode) {
      setCustomModelMode(false);
      if (modelOptions.length > 0 && !modelOptions.some((m) => m.id === draft.model)) {
        setDraft((d) => ({ ...d, model: modelOptions[0]!.id }));
      }
    } else {
      setCustomModelMode(true);
    }
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const err = validateProfileDraft(draft, connections);
    if (err) {
      setError(err);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const payload = {
        name: draft.name.trim(),
        connectionId: draft.connectionId,
        model: draft.model.trim(),
        icon: draft.icon,
        color: draft.color.trim().toLowerCase(),
        effort: draft.effort,
      };
      if (editingId === 'new') {
        const created = await store.addProfile(payload);
        setNotice(`Created profile "${created.name}".`);
      } else if (editingId) {
        await store.updateProfile(editingId, payload);
        setNotice(`Updated "${payload.name}".`);
      }
      closeEditor();
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : String(ex));
    } finally {
      setSaving(false);
    }
  };

  const duplicate = async (prof: ModelProfile) => {
    setError(null);
    try {
      const usedColors = new Set(profiles.map((p) => p.color.toLowerCase()));
      const nextColor = PROFILE_COLORS.find((c) => !usedColors.has(c.toLowerCase())) ?? prof.color;
      const copyName = `${prof.name} copy`.slice(0, 40);
      const copy = await store.addProfile({
        name: copyName,
        connectionId: prof.connectionId,
        model: prof.model,
        icon: prof.icon,
        color: nextColor,
        effort: prof.effort,
      });
      openEdit(copy);
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : String(ex));
    }
  };

  const moveProfile = async (fromIdx: number, toIdx: number) => {
    const ids = reorderList(
      profiles.map((p) => p.id),
      fromIdx,
      toIdx,
    );
    try {
      await store.reorderProfiles(ids);
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : String(ex));
    }
  };

  const confirmDelete = async (prof: ModelProfile) => {
    try {
      await store.removeProfile(prof.id);
      setConfirmDeleteId(null);
      setNotice(`Deleted "${prof.name}".`);
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : String(ex));
    }
  };

  const selectedIconMeta = PROFILE_ICON_VISUALS[draft.icon] ?? PROFILE_ICON_VISUALS.spark;
  const previewColor = isProfileColor(draft.color) ? draft.color : PROFILE_COLORS[2];

  return (
    <div className="pub-stack" data-testid="profiles-section">
      <div className="pub-section-head">
        <div>
          <p className="muted">
            Give each model setup its own name, plain geometric shape, and color so five Gemini profiles in one folder
            stay unmistakable at a glance.
          </p>
        </div>
        <div className="pub-head-actions">
          <button
            type="button"
            className="primary"
            onClick={openNew}
            disabled={connections.length === 0}
            data-testid="add-profile-btn"
          >
            <Icon name="plus" size={14} />
            New profile
          </button>
        </div>
      </div>

      {connections.length === 0 && (
        <div className="panel pub-empty">
          <p className="pub-empty-title">Add a connection first</p>
          <p className="muted">Model profiles point to a saved API key or Ollama connection.</p>
          <div className="row-actions">
            <button type="button" className="primary" onClick={onGoToConnections}>
              Open AIs and accounts
            </button>
          </div>
        </div>
      )}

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
        <form className="pub-editor panel" onSubmit={(e) => void save(e)} data-testid="profile-editor">
          <div className="pub-editor-head">
            <h3>{editingId === 'new' ? 'New model profile' : 'Edit model profile'}</h3>
            <button type="button" className="icon-btn" aria-label="Close editor" onClick={closeEditor}>
              <Icon name="x" size={15} />
            </button>
          </div>

          <div className="pub-preview-strip" aria-label="Live profile preview">
            <div className="pub-preview-cell">
              <span className="pub-preview-label">Sidebar row</span>
              <div className="pub-preview-sidebar-row">
                <ProfileGlyph icon={draft.icon} color={previewColor} size={14} />
                <span className="pub-preview-title">{draft.name.trim() || 'Untitled profile'}</span>
              </div>
            </div>
            <div className="pub-preview-cell">
              <span className="pub-preview-label">Crew &amp; bubble pill</span>
              <ProfileChip
                profile={{
                  name: draft.name.trim() || 'Untitled profile',
                  model: draft.model.trim() || 'model-id',
                  icon: draft.icon,
                  color: previewColor,
                }}
              />
            </div>
          </div>

          <div className="pub-form-grid">
            <div className="pub-field">
              <label className="pub-label" htmlFor={`${baseId}-name`}>
                Profile name
              </label>
              <input
                id={`${baseId}-name`}
                type="text"
                maxLength={40}
                className="text-input"
                value={draft.name}
                placeholder="For example Gemini Reviewer"
                onChange={(e) => {
                  setDraft((d) => ({ ...d, name: e.target.value }));
                  setError(null);
                }}
                data-testid="profile-name-input"
              />
            </div>

            <div className="pub-field">
              <label className="pub-label" htmlFor={`${baseId}-conn`}>
                Connection
              </label>
              <Select
                id={`${baseId}-conn`}
                className="select"
                value={draft.connectionId}
                onChange={(e) => onConnectionChange(e.target.value)}
                data-testid="profile-connection-select"
              >
                {connections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label} ({shortKindLabel(c.kind)})
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="pub-form-grid">
            <div className="pub-field">
              <div className="pub-label-row">
                <label className="pub-label" htmlFor={`${baseId}-model`}>
                  Model{modelsLoadPhase === 'loader' ? ' (loading...)' : ''}
                </label>
                {modelOptions.length > 0 && (
                  <button type="button" className="pub-link-btn" onClick={toggleCustomModel}>
                    {customModelMode ? 'Choose from list' : 'Custom model ID'}
                  </button>
                )}
              </div>
              {!customModelMode && modelOptions.length > 0 ? (
                <Select
                  id={`${baseId}-model`}
                  className="select mono"
                  value={draft.model}
                  onChange={(e) => {
                    setDraft((d) => ({ ...d, model: e.target.value }));
                    setError(null);
                  }}
                  data-testid="profile-model-select"
                >
                  {modelOptions.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name !== m.id ? `${m.name} (${m.id})` : m.id}
                    </option>
                  ))}
                </Select>
              ) : (
                <input
                  id={`${baseId}-model`}
                  type="text"
                  className="text-input mono"
                  value={draft.model}
                  placeholder="For example gemini-2.5-pro or qwen3:14b"
                  onChange={(e) => {
                    setDraft((d) => ({ ...d, model: e.target.value }));
                    setError(null);
                  }}
                  data-testid="profile-model-input"
                />
              )}
            </div>

            <div className="pub-field">
              <span className="pub-label">Reasoning effort</span>
              <div className="pub-segmented" role="group" aria-label="Reasoning effort">
                {EFFORT_CHOICES.map((ch) => (
                  <button
                    key={ch.label}
                    type="button"
                    className={`pub-seg-btn${draft.effort === ch.value ? ' active' : ''}`}
                    aria-pressed={draft.effort === ch.value}
                    onClick={() => setDraft((d) => ({ ...d, effort: ch.value }))}
                  >
                    {ch.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="pub-picker-split">
            <div className="pub-field">
              <div className="pub-label-row">
                <span className="pub-label">Shape</span>
                <span className="pub-picker-readout">{selectedIconMeta.label}</span>
              </div>
              <div className="pub-icon-grid pub-icon-grid-6" role="group" aria-label="Profile geometric shape">
                {PROFILE_ICON_LIST.map((item) => {
                  const selected = draft.icon === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`pub-icon-btn${selected ? ' selected' : ''}`}
                      aria-label={item.label}
                      aria-pressed={selected}
                      title={item.label}
                      onClick={() => setDraft((d) => ({ ...d, icon: item.id }))}
                      data-testid={`profile-icon-${item.id}`}
                    >
                      <ProfileGlyph icon={item.id} color={previewColor} size={16} />
                    </button>
                  );
                })}
              </div>
              <p className="pub-hint">Plain geometric shapes only (never vendor logos).</p>
            </div>

            <div className="pub-field">
              <div className="pub-label-row">
                <span className="pub-label">Color</span>
                <span className="pub-picker-readout">{labelForColor(draft.color)}</span>
              </div>
              <div className="pub-color-grid" role="group" aria-label="Profile color">
                {PROFILE_COLORS.map((hex) => {
                  const selected = draft.color.toLowerCase() === hex.toLowerCase();
                  return (
                    <button
                      key={hex}
                      type="button"
                      className={`pub-color-btn${selected ? ' selected' : ''}`}
                      aria-label={labelForColor(hex)}
                      aria-pressed={selected}
                      title={labelForColor(hex)}
                      onClick={() => setDraft((d) => ({ ...d, color: hex }))}
                      data-testid={`profile-color-${hex.slice(1)}`}
                    >
                      <span className="pub-color-dot" style={{ backgroundColor: hex }} aria-hidden="true" />
                    </button>
                  );
                })}
              </div>
              <div className="pub-hex-row">
                <input
                  type="color"
                  className="pub-color-native"
                  aria-label="Pick custom color"
                  value={previewColor}
                  onChange={(e) => setDraft((d) => ({ ...d, color: e.target.value }))}
                />
                <input
                  type="text"
                  className="text-input mono pub-hex-input"
                  aria-label="Custom hex color"
                  value={draft.color}
                  maxLength={7}
                  placeholder="#4f8ff7"
                  onChange={(e) => {
                    setDraft((d) => ({ ...d, color: e.target.value }));
                    setError(null);
                  }}
                />
              </div>
            </div>
          </div>

          {error && (
            <p className="pub-error" role="alert">
              {error}
            </p>
          )}

          <div className="pub-editor-foot">
            <button type="button" className="secondary" onClick={closeEditor}>
              Cancel
            </button>
            <button type="submit" className="primary" disabled={saving} data-testid="profile-save-btn">
              {saving ? 'Saving...' : editingId === 'new' ? 'Create profile' : 'Save changes'}
            </button>
          </div>
        </form>
      )}

      {profiles.length > 0 && (
        <div className="pub-filter-bar" role="group" aria-label="Filter profiles by provider">
          <button
            type="button"
            className={`pub-filter-chip${kindFilter === 'all' ? ' active' : ''}`}
            aria-pressed={kindFilter === 'all'}
            onClick={() => setKindFilter('all')}
          >
            All ({profiles.length})
          </button>
          {[...kindCounts.entries()].map(([kind, count]) => (
            <button
              key={kind}
              type="button"
              className={`pub-filter-chip${kindFilter === kind ? ' active' : ''}`}
              aria-pressed={kindFilter === kind}
              onClick={() => setKindFilter(kind)}
              data-testid={`profile-filter-${kind}`}
            >
              {shortKindLabel(kind)} ({count})
            </button>
          ))}
        </div>
      )}

      {profiles.length === 0 && connections.length > 0 && !editingId && (
        <div className="panel pub-empty">
          <p className="pub-empty-title">No model profiles yet</p>
          <p className="muted">
            Create one or more profiles from your saved connections. Five Gemini profiles can each have a distinct name
            and color.
          </p>
          <div className="row-actions">
            <button type="button" className="primary" onClick={openNew}>
              <Icon name="plus" size={14} />
              New profile
            </button>
          </div>
        </div>
      )}

      {visibleProfiles.length > 0 && (
        <div className="panel pub-list" data-testid="profiles-list">
          {visibleProfiles.map((prof) => {
            const conn = connectionById.get(prof.connectionId);
            const iconMeta = PROFILE_ICON_VISUALS[prof.icon] ?? PROFILE_ICON_VISUALS.spark;
            const linkedCrews = crewsUsingProfile(crews, prof.id);
            const confirming = confirmDeleteId === prof.id;
            const globalIndex = profiles.findIndex((p) => p.id === prof.id);
            return (
              <div key={prof.id} className="pub-row" data-testid={`profile-row-${prof.id}`}>
                <ProfileGlyph icon={prof.icon} color={prof.color} size={16} framed />
                <div className="pub-row-main">
                  <div className="pub-row-title-line">
                    <span className="pub-row-title">{prof.name}</span>
                    {globalIndex === 0 && <span className="pub-badge pub-badge-accent">First</span>}
                    <span className="pub-meta-pill mono">{prof.model}</span>
                    {prof.effort && <span className="pub-badge">Effort: {prof.effort}</span>}
                  </div>
                  <div className="pub-row-meta">
                    <span>{conn ? conn.label : 'Missing connection'}</span>
                    <span>
                      {labelForColor(prof.color)} {iconMeta.label.toLowerCase()}
                    </span>
                    {linkedCrews.length > 0 && (
                      <span>
                        In {linkedCrews.length} crew{linkedCrews.length === 1 ? '' : 's'}
                      </span>
                    )}
                  </div>
                  {confirming && (
                    <div className="pub-confirm-bar">
                      <span>
                        {linkedCrews.length > 0
                          ? `Delete "${prof.name}"? Chats keep their history and ask for a new profile; it will also leave ${linkedCrews.map((c) => c.name).join(', ')}.`
                          : `Delete "${prof.name}"? Existing chats keep their history and ask for a new profile.`}
                      </span>
                      <div className="pub-confirm-actions">
                        <button type="button" className="secondary" onClick={() => setConfirmDeleteId(null)}>
                          Cancel
                        </button>
                        <button type="button" className="danger" onClick={() => void confirmDelete(prof)}>
                          Delete
                        </button>
                      </div>
                    </div>
                  )}
                </div>
                <div className="pub-row-actions">
                  {kindFilter === 'all' && profiles.length > 1 && (
                    <>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Move ${prof.name} up`}
                        disabled={globalIndex <= 0}
                        onClick={() => void moveProfile(globalIndex, globalIndex - 1)}
                      >
                        <Icon name="chevronLeft" size={14} className="pub-rot-up" />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Move ${prof.name} down`}
                        disabled={globalIndex < 0 || globalIndex >= profiles.length - 1}
                        onClick={() => void moveProfile(globalIndex, globalIndex + 1)}
                      >
                        <Icon name="chevronDown" size={14} />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => openEdit(prof)}
                    data-testid={`profile-edit-${prof.id}`}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    title="Duplicate profile"
                    aria-label={`Duplicate ${prof.name}`}
                    onClick={() => void duplicate(prof)}
                  >
                    <Icon name="copy" size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Delete ${prof.name}`}
                    onClick={() => setConfirmDeleteId(confirming ? null : prof.id)}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
