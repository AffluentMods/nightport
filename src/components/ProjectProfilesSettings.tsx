import { useCallback, useEffect, useState } from 'react';
import { findCatalogPlugin, authLabel } from '../../electron/shared/mcp-catalog';
import { PROJECT_PROFILES, projectProfileById, type ProjectProfileId } from '../../electron/shared/project-profiles';
import type { McpServerView } from '../../electron/shared/mcp';
import type { Project } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { offerToolServer } from '../toolServerHandoff';
import { SettingNote, SettingsGroup } from './SettingsKit';
import './project-profiles.css';
import { useLoadingPhase } from './loadingPhase';

/**
 * Per-project workspace profiles (Mobile app, Game / Steam, Web and software).
 * Uses strictly verified MCP catalog entries; nothing installs or connects without user approval.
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
      .then(([projList, settings, mcp]) => {
        if (!alive) return;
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
    <div className="pp-block" data-testid="project-profiles">
      <SettingsGroup
        title="Project profiles"
        id="project-profiles"
        description="Pick a workspace preset per project to prioritize its verified tool servers in Catalog Mode and surface matching review checks. Nothing installs or runs until you approve it."
      >
        {!loaded || loadedPhase !== 'ready' ? (
          loadedPhase === 'loader' ? (
            <SettingNote>Loading projects…</SettingNote>
          ) : null
        ) : projects.length === 0 ? (
          <SettingNote>Add a project folder first to assign a workspace profile.</SettingNote>
        ) : (
          <div className="pp-body">
            <div className="pp-toolbar">
              <label className="pp-project-label" htmlFor="pp-project-select">
                <span>Project</span>
                <select
                  id="pp-project-select"
                  className="select-input"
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
                </select>
              </label>
              <span className="pp-catalog-pill" data-testid="project-profile-catalog-note">
                Catalog Mode: schemas loaded on demand
              </span>
            </div>

            <div className="pp-grid" role="radiogroup" aria-label="Workspace profile">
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
                  <strong>General</strong>
                  <span className={`pp-badge${activeProfileId === null ? ' on' : ''}`}>
                    {activeProfileId === null ? 'Selected' : 'Default'}
                  </span>
                </span>
                <span className="pp-card-desc">
                  No domain preset. All enabled servers use standard tool thresholds.
                </span>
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
                      <span className={`pp-badge${selected ? ' on' : ''}`}>{selected ? 'Selected' : 'Preset'}</span>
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
                          <span className="pp-server-meta">
                            {authLabel(entry.auth)} · {entry.needs}
                          </span>
                        </div>
                        {configured ? (
                          <span className="pp-badge on">Configured</span>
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
                  <div className="pp-meta-row">
                    <span className="pp-meta-label">Visual QA lane</span>
                    <span>{activeProfile.qaLane}</span>
                  </div>
                  <div className="pp-meta-row">
                    <span className="pp-meta-label">Vault playbook tags</span>
                    <span className="mono">{activeProfile.vaultTags.join(', ')}</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </SettingsGroup>
    </div>
  );
}
