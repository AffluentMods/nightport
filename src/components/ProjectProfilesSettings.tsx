import { useCallback, useEffect, useState } from 'react';
import { findCatalogPlugin } from '../../electron/shared/mcp-catalog';
import { PROJECT_PROFILES, projectProfileById, type ProjectProfileId } from '../../electron/shared/project-profiles';
import type { McpServerView } from '../../electron/shared/mcp';
import type { Project } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { offerToolServer } from '../toolServerHandoff';
import { FoldingRow } from '../settings/parts';
import { SettingNote } from './SettingsKit';
import './project-profiles.css';
import { useLoadingPhase } from './loadingPhase';
import { Select } from './Select';

/**
 * What kind each project is (an app, a game, a website), so that the tools that fit come first.
 * They are entries of the tool catalog; nothing is added without my yes.
 */
export function ProjectProfilesSettings({ onError }: { onError(message: string): void }) {
  const r = useRedactor();
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [profileMap, setProfileMap] = useState<Record<string, ProjectProfileId>>({});
  const [servers, setServers] = useState<McpServerView[]>([]);
  const [loaded, setLoaded] = useState(false);
  const loadedPhase = useLoadingPhase(!loaded);
  const [saving, setSaving] = useState(false);

  const report = useCallback((e: unknown) => onError(e instanceof Error ? e.message : String(e)), [onError]);

  useEffect(() => {
    let alive = true;
    Promise.all([unwrap(api.projects.list()), unwrap(api.settings.get()), unwrap(api.mcp.list())])
      .then(([all, settings, mcp]) => {
        if (!alive) return;
        // Chats without a project are in one too: it has no kind.
        const projList = all.filter((p) => !p.general);
        setProjects(projList);
        setSelectedId((cur) => (cur && projList.some((p) => p.id === cur) ? cur : (projList[0]?.id ?? null)));
        setProfileMap(settings.projectProfiles ?? {});
        setServers(mcp.servers);
        setLoaded(true);
      })
      .catch(report);
    return () => {
      alive = false;
    };
  }, [report]);

  const activeProfileId: ProjectProfileId | null =
    selectedId !== null ? (profileMap[String(selectedId)] ?? null) : null;
  const activeProfile = projectProfileById(activeProfileId);
  const configuredNames = new Set(servers.map((s) => s.name));

  const chooseProfile = (next: ProjectProfileId | null) => {
    if (selectedId === null || saving) return;
    setSaving(true);
    void unwrap(api.settings.setProjectProfile({ projectId: selectedId, profileId: next }))
      .then((updated) => setProfileMap(updated))
      .catch(report)
      .finally(() => setSaving(false));
  };

  return (
    <FoldingRow
      id="project-profiles"
      testId="project-profiles"
      icon="folder"
      title="What kind of project it is"
      subtitle="Puts the tools that fit an app, a game or a website first. Nothing is added until you say so"
      button="Choose"
    >
      <>
        {!loaded || loadedPhase !== 'ready' ? (
          loadedPhase === 'loader' ? (
            <SettingNote>Loading projects…</SettingNote>
          ) : null
        ) : projects.length === 0 ? (
          <SettingNote>Add a project first. Then say here what kind it is.</SettingNote>
        ) : (
          <div className="pp-body">
            <div className="pp-toolbar">
              <label className="pp-project-label" htmlFor="pp-project-select">
                <span>Project</span>
                <Select
                  id="pp-project-select"
                  value={selectedId ?? ''}
                  onChange={(e) => setSelectedId(Number(e.target.value))}
                  data-testid="project-profile-project"
                >
                  {projects.map((p) => {
                    const assigned = projectProfileById(profileMap[String(p.id)]);
                    return (
                      <option key={p.id} value={p.id}>
                        {assigned ? `${r.name(p.name)} (${assigned.title})` : r.name(p.name)}
                      </option>
                    );
                  })}
                </Select>
              </label>
              <span className="sp-note" data-testid="project-profile-note">
                Your AIs look at the tools that fit first. They can still use all others
              </span>
            </div>

            <div className="pp-grid" role="radiogroup" aria-label="What kind of project it is">
              <button
                type="button"
                role="radio"
                aria-checked={activeProfileId === null}
                disabled={saving}
                className={`pp-card${activeProfileId === null ? ' active' : ''}`}
                onClick={() => chooseProfile(null)}
                data-testid="project-profile-none"
              >
                <span className="pp-card-head">
                  <strong>Anything else</strong>
                  {activeProfileId === null && <span className="pp-badge on">Chosen</span>}
                </span>
                <span className="pp-card-desc">No tools go first</span>
              </button>

              {PROJECT_PROFILES.map((p) => {
                const selected = activeProfileId === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={saving}
                    className={`pp-card${selected ? ' active' : ''}`}
                    onClick={() => chooseProfile(p.id)}
                    data-testid={`project-profile-${p.id}`}
                  >
                    <span className="pp-card-head">
                      <strong>{p.title}</strong>
                      {selected && <span className="pp-badge on">Chosen</span>}
                    </span>
                    <span className="pp-card-desc">{p.tagline}</span>
                  </button>
                );
              })}
            </div>

            {activeProfile && selectedId !== null && (
              <div className="pp-detail" data-testid="project-profile-detail">
                <p className="pp-detail-summary">{activeProfile.summary}</p>
                <div className="pp-detail-list">
                  {activeProfile.recommendedServers.map((serverName) => {
                    const entry = findCatalogPlugin(serverName);
                    if (!entry) return null;
                    const configured = configuredNames.has(entry.name);
                    return (
                      <div
                        key={entry.name}
                        className="pp-server-row"
                        data-testid={`project-profile-server-${entry.name}`}
                      >
                        <div className="pp-server-info">
                          <strong>{entry.title}</strong>
                          <span className="pp-server-meta">Needs: {entry.needs}</span>
                        </div>
                        {configured ? (
                          <span className="pp-badge on">Added</span>
                        ) : (
                          <button
                            type="button"
                            className="secondary small"
                            onClick={() => offerToolServer({ setup: entry.setupText, projectIds: [selectedId] })}
                            data-testid={`project-profile-setup-${entry.name}`}
                          >
                            Set up
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </>
    </FoldingRow>
  );
}
