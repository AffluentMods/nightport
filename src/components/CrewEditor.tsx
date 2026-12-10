import { useEffect, useId, useMemo, useState } from 'react';
import {
  CREW_ROLE_INSTRUCTION_MAX,
  CREW_ROLE_NAME_MAX,
  type Crew,
  type CrewMemberRole,
} from '../../electron/shared/profiles';
import { shortKindLabel } from '../public-ui/catalog';
import { reorderList, validateCrewDraft, type CrewDraft, type ProfilesStoreValue } from '../public-ui/profilesStore';
import { Icon } from './Icon';
import { ProfileChip, ProfileGlyph } from './ProfileGlyph';

function emptyCrewDraft(): CrewDraft {
  return {
    name: '',
    profileIds: [],
    roles: {},
    leadProfileId: null,
  };
}

function draftFromCrew(crew: Crew): CrewDraft {
  const roles: Record<string, CrewMemberRole> = {};
  if (crew.roles) {
    for (const [pid, role] of Object.entries(crew.roles)) {
      roles[pid] = { name: role.name, instruction: role.instruction };
    }
  }
  return {
    name: crew.name,
    profileIds: [...crew.profileIds],
    roles,
    leadProfileId: crew.leadProfileId ?? null,
  };
}

export function CrewEditor({ store, onGoToProfiles }: { store: ProfilesStoreValue; onGoToProfiles(): void }) {
  const { crews, profiles, profileById, connectionById, pauseFocusRefresh } = store;

  const [editingId, setEditingId] = useState<string | 'new' | null>(null);
  const [draft, setDraft] = useState<CrewDraft>(emptyCrewDraft);
  const [pickerQuery, setPickerQuery] = useState('');
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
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
    setDragIndex(null);
    setDropIndex(null);
    setError(null);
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
    setDraft(emptyCrewDraft());
    setPickerQuery('');
    setError(null);
    setConfirmDeleteId(null);
  };

  const openEdit = (crew: Crew) => {
    setEditingId(crew.id);
    setDraft(draftFromCrew(crew));
    setPickerQuery('');
    setError(null);
    setConfirmDeleteId(null);
  };

  const addMember = (profileId: string) => {
    setDraft((d) => {
      const kept = d.profileIds.filter((id) => profileById.has(id));
      if (kept.includes(profileId) || kept.length >= 8) return d;
      return { ...d, profileIds: [...kept, profileId] };
    });
    setError(null);
  };

  const removeMember = (index: number) => {
    setDraft((d) => {
      const removedId = d.profileIds[index];
      const nextRoles = { ...(d.roles ?? {}) };
      if (removedId) delete nextRoles[removedId];
      return {
        ...d,
        profileIds: d.profileIds.filter((_, i) => i !== index),
        roles: nextRoles,
        leadProfileId: d.leadProfileId === removedId ? null : (d.leadProfileId ?? null),
      };
    });
  };

  const setMemberRole = (profileId: string, patch: Partial<CrewMemberRole>) => {
    setDraft((d) => {
      const cur = d.roles?.[profileId] ?? { name: '', instruction: '' };
      return {
        ...d,
        roles: {
          ...(d.roles ?? {}),
          [profileId]: { ...cur, ...patch },
        },
      };
    });
    setError(null);
  };

  const toggleLead = (profileId: string) => {
    setDraft((d) => ({
      ...d,
      leadProfileId: d.leadProfileId === profileId ? null : profileId,
    }));
    setError(null);
  };

  const moveMember = (from: number, to: number) => {
    setDraft((d) => ({
      ...d,
      profileIds: reorderList(d.profileIds, from, to),
    }));
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const validIds = draft.profileIds.filter((id) => profileById.has(id));
    const cleanedRoles: Record<string, CrewMemberRole> = {};
    for (const pid of validIds) {
      const r = draft.roles?.[pid];
      if (!r) continue;
      const name = r.name.trim();
      const instruction = r.instruction.trim();
      if (name || instruction) cleanedRoles[pid] = { name, instruction };
    }
    const leadProfileId = draft.leadProfileId && validIds.includes(draft.leadProfileId) ? draft.leadProfileId : null;
    const cleanedDraft: CrewDraft = {
      name: draft.name,
      profileIds: validIds,
      roles: Object.keys(cleanedRoles).length ? cleanedRoles : undefined,
      leadProfileId,
    };
    const err = validateCrewDraft(cleanedDraft, profiles);
    if (err) {
      setError(err);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const saved = await store.saveCrew({
        ...(editingId && editingId !== 'new' ? { id: editingId } : {}),
        name: draft.name.trim(),
        profileIds: validIds,
        ...(cleanedDraft.roles ? { roles: cleanedDraft.roles } : {}),
        leadProfileId,
      });
      setNotice(editingId === 'new' ? `Created crew "${saved.name}".` : `Updated crew "${saved.name}".`);
      closeEditor();
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : String(ex));
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async (crew: Crew) => {
    try {
      await store.removeCrew(crew.id);
      setConfirmDeleteId(null);
      setNotice(`Deleted crew "${crew.name}".`);
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : String(ex));
    }
  };

  const filteredPickerProfiles = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    if (!q) return profiles;
    return profiles.filter((p) => {
      const conn = connectionById.get(p.connectionId);
      const kind = conn ? shortKindLabel(conn.kind) : '';
      return `${p.name} ${p.model} ${conn?.label ?? ''} ${kind}`.toLowerCase().includes(q);
    });
  }, [profiles, connectionById, pickerQuery]);

  const activeDraftIds = draft.profileIds.filter((id) => profileById.has(id));

  return (
    <div className="pub-stack" data-testid="crews-section">
      <div className="pub-section-head">
        <div>
          <p className="muted">
            Crews replace Add Trio. Pick 1 to 8 unique model profiles, set their order for new folders and huddle turns,
            and reuse them anywhere.
          </p>
        </div>
        <div className="pub-head-actions">
          <button
            type="button"
            className="primary"
            onClick={openNew}
            disabled={profiles.length === 0}
            data-testid="add-crew-btn"
          >
            <Icon name="plus" size={14} />
            New crew
          </button>
        </div>
      </div>

      {profiles.length === 0 && (
        <div className="panel pub-empty">
          <p className="pub-empty-title">Create a model profile first</p>
          <p className="muted">Crews are ordered lineups of your saved model profiles.</p>
          <div className="row-actions">
            <button type="button" className="primary" onClick={onGoToProfiles}>
              Go to Model Profiles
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
        <form className="pub-editor panel" onSubmit={(e) => void save(e)} data-testid="crew-editor">
          <div className="pub-editor-head">
            <h3>{editingId === 'new' ? 'New crew' : 'Edit crew'}</h3>
            <button type="button" className="icon-btn" aria-label="Close editor" onClick={closeEditor}>
              <Icon name="x" size={15} />
            </button>
          </div>

          <div className="pub-field">
            <label className="pub-label" htmlFor={`${baseId}-name`}>
              Crew name
            </label>
            <input
              id={`${baseId}-name`}
              type="text"
              maxLength={40}
              className="text-input"
              value={draft.name}
              placeholder="For example Review Panel"
              onChange={(e) => {
                setDraft((d) => ({ ...d, name: e.target.value }));
                setError(null);
              }}
              data-testid="crew-name-input"
            />
          </div>

          <div className="pub-crew-builder">
            <div className="pub-crew-pane">
              <div className="pub-label-row">
                <span className="pub-label">Lineup order ({activeDraftIds.length}/8)</span>
                <span className="pub-picker-readout">Drag or use arrows to reorder</span>
              </div>

              {activeDraftIds.length === 0 ? (
                <div className="pub-crew-empty" data-testid="crew-lineup-empty">
                  Pick profiles on the right to build this crew. Order here sets folder creation order and huddle turns.
                </div>
              ) : (
                <ol className="pub-crew-order-list" data-testid="crew-lineup-list">
                  {activeDraftIds.map((pid, index) => {
                    const prof = profileById.get(pid)!;
                    const isDragging = dragIndex === index;
                    const isDropTarget = dropIndex === index && dragIndex !== null && dragIndex !== index;
                    return (
                      <li
                        key={pid}
                        className={`pub-crew-member${isDragging ? ' dragging' : ''}${isDropTarget ? ' drop-target' : ''}`}
                        draggable
                        onDragStart={() => {
                          setDragIndex(index);
                          setDropIndex(index);
                        }}
                        onDragOver={(e) => {
                          e.preventDefault();
                          if (dropIndex !== index) setDropIndex(index);
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (dragIndex !== null && dragIndex !== index) {
                            moveMember(dragIndex, index);
                          }
                          setDragIndex(null);
                          setDropIndex(null);
                        }}
                        onDragEnd={() => {
                          setDragIndex(null);
                          setDropIndex(null);
                        }}
                        data-testid={`crew-member-${index}`}
                      >
                        <div className="pub-crew-member-top">
                          <span className="pub-crew-rank" aria-label={`Position ${index + 1}`}>
                            {index + 1}
                          </span>
                          <ProfileGlyph icon={prof.icon} color={prof.color} size={14} framed />
                          <div className="pub-crew-member-info">
                            <span className="pub-crew-member-name">{prof.name}</span>
                            <span className="pub-crew-member-model mono">{prof.model}</span>
                          </div>
                          <div className="pub-crew-member-controls">
                            <button
                              type="button"
                              className={`pub-crew-lead-btn${draft.leadProfileId === pid ? ' on' : ''}`}
                              aria-pressed={draft.leadProfileId === pid}
                              title="Mark as the crew lead (optional)"
                              onClick={() => toggleLead(pid)}
                              data-testid={`crew-lead-${index}`}
                            >
                              Lead
                            </button>
                            <button
                              type="button"
                              className="icon-btn"
                              aria-label={`Move ${prof.name} up`}
                              disabled={index === 0}
                              onClick={() => moveMember(index, index - 1)}
                              data-testid={`crew-move-up-${index}`}
                            >
                              <Icon name="chevronLeft" size={14} className="pub-rot-up" />
                            </button>
                            <button
                              type="button"
                              className="icon-btn"
                              aria-label={`Move ${prof.name} down`}
                              disabled={index === activeDraftIds.length - 1}
                              onClick={() => moveMember(index, index + 1)}
                              data-testid={`crew-move-down-${index}`}
                            >
                              <Icon name="chevronDown" size={14} />
                            </button>
                            <button
                              type="button"
                              className="icon-btn"
                              aria-label={`Remove ${prof.name} from crew`}
                              onClick={() => removeMember(index)}
                              data-testid={`crew-remove-${index}`}
                            >
                              <Icon name="x" size={14} />
                            </button>
                          </div>
                        </div>
                        <div className="pub-crew-member-role">
                          <input
                            type="text"
                            className="text-input pub-crew-role-name"
                            maxLength={CREW_ROLE_NAME_MAX}
                            value={draft.roles?.[pid]?.name ?? ''}
                            placeholder="Role (optional, e.g. Builder)"
                            aria-label={`Role name for ${prof.name}`}
                            onChange={(e) => setMemberRole(pid, { name: e.target.value })}
                            data-testid={`crew-role-name-${index}`}
                          />
                          <textarea
                            className="text-input pub-crew-role-prompt"
                            rows={2}
                            maxLength={CREW_ROLE_INSTRUCTION_MAX}
                            value={draft.roles?.[pid]?.instruction ?? ''}
                            placeholder="Job description sent on first turn (optional, max 600 chars; grants no extra permissions)"
                            aria-label={`Role instruction for ${prof.name}`}
                            onChange={(e) => setMemberRole(pid, { instruction: e.target.value })}
                            data-testid={`crew-role-prompt-${index}`}
                          />
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>

            <div className="pub-crew-pane">
              <div className="pub-label-row">
                <span className="pub-label">Add profiles</span>
                <span className="pub-picker-readout">{profiles.length} available</span>
              </div>
              <input
                type="search"
                className="text-input"
                value={pickerQuery}
                placeholder="Filter profiles..."
                aria-label="Filter profiles to add"
                onChange={(e) => setPickerQuery(e.target.value)}
              />
              <div className="pub-crew-picker-list" data-testid="crew-profile-picker">
                {filteredPickerProfiles.map((prof) => {
                  const inCrew = activeDraftIds.includes(prof.id);
                  const full = activeDraftIds.length >= 8;
                  const conn = connectionById.get(prof.connectionId);
                  return (
                    <div key={prof.id} className="pub-crew-picker-row">
                      <ProfileGlyph icon={prof.icon} color={prof.color} size={14} />
                      <div className="pub-crew-picker-info">
                        <span className="pub-crew-member-name">{prof.name}</span>
                        <span className="pub-crew-member-model mono">
                          {prof.model}
                          {conn ? ` · ${conn.label}` : ''}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="secondary pub-add-mini"
                        disabled={inCrew || full}
                        onClick={() => addMember(prof.id)}
                        data-testid={`crew-add-${prof.id}`}
                      >
                        {inCrew ? (
                          'Added'
                        ) : (
                          <>
                            <Icon name="plus" size={12} />
                            Add
                          </>
                        )}
                      </button>
                    </div>
                  );
                })}
                {filteredPickerProfiles.length === 0 && (
                  <p className="muted pub-hint">No profiles match "{pickerQuery.trim()}".</p>
                )}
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
            <button type="submit" className="primary" disabled={saving} data-testid="crew-save-btn">
              {saving ? 'Saving...' : editingId === 'new' ? 'Save crew' : 'Save changes'}
            </button>
          </div>
        </form>
      )}

      {crews.length === 0 && profiles.length > 0 && !editingId && (
        <div className="panel pub-empty">
          <p className="pub-empty-title">No crews yet</p>
          <p className="muted">
            Group profiles into a crew to populate a sidebar folder or start a multi-model huddle in one click.
          </p>
          <div className="row-actions">
            <button type="button" className="primary" onClick={openNew}>
              <Icon name="plus" size={14} />
              New crew
            </button>
          </div>
        </div>
      )}

      {crews.length > 0 && (
        <div className="panel pub-list" data-testid="crews-list">
          {crews.map((crew) => {
            const members = crew.profileIds
              .map((pid) => profileById.get(pid))
              .filter((p): p is NonNullable<typeof p> => Boolean(p));
            const confirming = confirmDeleteId === crew.id;
            return (
              <div key={crew.id} className="pub-row pub-crew-card" data-testid={`crew-row-${crew.id}`}>
                <div className="pub-row-main">
                  <div className="pub-row-title-line">
                    <span className="pub-row-title">{crew.name}</span>
                    <span className="pub-badge">
                      {members.length} {members.length === 1 ? 'profile' : 'profiles'}
                    </span>
                  </div>
                  <div className="pub-chip-row" aria-label="Ordered profiles in crew">
                    {members.length > 0 ? (
                      members.map((prof, idx) => {
                        const role = crew.roles?.[prof.id];
                        const isLead = crew.leadProfileId === prof.id;
                        return (
                          <span key={prof.id} className="pub-crew-chip-wrap">
                            <ProfileChip profile={prof} order={idx + 1} compact />
                            {role?.name && (
                              <span className="pub-badge" title={role.instruction || role.name}>
                                {role.name}
                              </span>
                            )}
                            {isLead && <span className="pub-badge pub-badge-lead">Lead</span>}
                          </span>
                        );
                      })
                    ) : (
                      <span className="muted">No active profiles left in this crew. Edit to pick profiles.</span>
                    )}
                  </div>
                  {confirming && (
                    <div className="pub-confirm-bar">
                      <span>Delete "{crew.name}"? Existing chats in folders are not affected.</span>
                      <div className="pub-confirm-actions">
                        <button type="button" className="secondary" onClick={() => setConfirmDeleteId(null)}>
                          Cancel
                        </button>
                        <button type="button" className="danger" onClick={() => void confirmDelete(crew)}>
                          Delete
                        </button>
                      </div>
                    </div>
                  )}
                </div>
                <div className="pub-row-actions">
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => openEdit(crew)}
                    data-testid={`crew-edit-${crew.id}`}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Delete ${crew.name}`}
                    onClick={() => setConfirmDeleteId(confirming ? null : crew.id)}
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
