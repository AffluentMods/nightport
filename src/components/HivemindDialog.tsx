// New Hivemind dialog: always available from the sidebar, Home, or any folder menu.
// Lets you choose a folder location on disk (existing project or browse for a new one) and pick
// which connected AIs/models to include (defaults to 1 of each connected model, always editable).
import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  Chat,
  HivemindMemberSpec,
  Project,
  ProjectFolder,
  ProviderId,
} from '../../electron/shared/types';
import type { TrioAccount } from '../../electron/chat/trio';
import { api, unwrap } from '../api';
import { useProfilesStore } from '../public-ui/profilesStore';
import { Icon, ModelIcon } from './Icon';
import { ProfileGlyph } from './ProfileGlyph';

interface ModelChoice {
  key: string;
  label: string;
  sub: string;
  spec: HivemindMemberSpec;
  defaultOn: boolean;
  provider: ProviderId;
  color?: string;
  icon?: string;
}

export function HivemindDialog({
  projects,
  initialProjectId,
  targetFolder,
  claudeAccounts,
  onCreated,
  onProjectAdded,
  onClose,
  onError,
}: {
  projects: Project[];
  initialProjectId?: number | null;
  targetFolder?: ProjectFolder | null;
  claudeAccounts: TrioAccount[];
  onCreated(result: { folder: ProjectFolder; chats: Chat[] }): void;
  onProjectAdded(project: Project): void;
  onClose(): void;
  onError(message: string): void;
}) {
  const { edition, profiles } = useProfilesStore();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [projectId, setProjectId] = useState<number | null>(
    () => initialProjectId ?? projects[0]?.id ?? null,
  );
  const [folderName, setFolderName] = useState(
    () => targetFolder?.name ?? projects.find((p) => p.id === (initialProjectId ?? projects[0]?.id))?.name ?? '',
  );
  const [ollamaReady, setOllamaReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pickingFolder, setPickingFolder] = useState(false);

  useEffect(() => {
    const d = dialogRef.current;
    if (d && !d.open) d.showModal();
    return () => {
      if (d?.open) d.close();
    };
  }, []);

  useEffect(() => {
    void api.setup
      .detectClients()
      .then((r) => {
        if (!r.ok) return;
        const ol = r.data.find((c) => c.id === 'ollama');
        if (ol?.connected) setOllamaReady(true);
      })
      .catch(() => undefined);
  }, []);

  const choices = useMemo<ModelChoice[]>(() => {
    const out: ModelChoice[] = [];
    if (edition !== 'public') {
      const accounts = claudeAccounts.length
        ? claudeAccounts
        : [{ id: 'default', name: 'Personal', isDefault: true }];
      accounts.forEach((acc, i) => {
        out.push({
          key: `claude:${acc.isDefault ? 'default' : acc.id}`,
          label: accounts.length > 1 ? `Claude (${acc.name})` : 'Claude',
          sub: acc.isDefault ? 'Default Claude Code account' : `Claude Code · ${acc.name}`,
          spec: { provider: 'claude', claudeAccount: acc.isDefault ? null : acc.id },
          defaultOn: i === 0 || /work/i.test(acc.name) || acc.id === 'work',
          provider: 'claude',
        });
      });
      out.push({
        key: 'gemini',
        label: 'Gemini',
        sub: 'Google AI plan (Antigravity)',
        spec: { provider: 'gemini' },
        defaultOn: true,
        provider: 'gemini',
      });
      out.push({
        key: 'codex',
        label: 'Codex',
        sub: 'OpenAI Codex CLI',
        spec: { provider: 'codex' },
        defaultOn: true,
        provider: 'codex',
      });
      out.push({
        key: 'ollama',
        label: 'Ollama (open model)',
        sub: ollamaReady ? 'Running locally' : 'Local open-weight model',
        spec: { provider: 'ollama' },
        defaultOn: ollamaReady,
        provider: 'ollama',
      });
    }
    for (const p of profiles) {
      out.push({
        key: `profile:${p.id}`,
        label: p.name,
        sub: p.model,
        spec: { provider: 'api', profileId: p.id, title: p.name },
        defaultOn: edition === 'public' || out.length < 4,
        provider: 'api',
        color: p.color,
        icon: p.icon,
      });
    }
    return out;
  }, [edition, claudeAccounts, profiles, ollamaReady]);

  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const initialized = useRef(false);
  useEffect(() => {
    if (choices.length === 0) return;
    if (!initialized.current) {
      initialized.current = true;
      const defaults = choices.filter((c) => c.defaultOn).map((c) => c.key);
      setSelected(new Set(defaults.length > 0 ? defaults : choices.slice(0, 3).map((c) => c.key)));
    }
  }, [choices]);

  const toggle = (key: string) =>
    setSelected((cur) => {
      const next = new Set(cur);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const pickDiskFolder = async () => {
    setPickingFolder(true);
    try {
      const picked = await unwrap(api.projects.pickFolder());
      if (!picked) return;
      const added = await unwrap(api.projects.add({ path: picked }));
      onProjectAdded(added);
      setProjectId(added.id);
      if (!targetFolder) setFolderName(added.name);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setPickingFolder(false);
    }
  };

  const chosenSpecs = choices.filter((c) => selected.has(c.key)).map((c) => c.spec);
  const currentProject = projects.find((p) => p.id === projectId) ?? null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId) {
      onError('Choose a project folder first.');
      return;
    }
    if (chosenSpecs.length === 0) {
      onError('Pick at least one AI model for the Hivemind.');
      return;
    }
    setBusy(true);
    try {
      const result = await unwrap(
        api.projectFolders.createHivemind({
          projectId,
          folderId: targetFolder ? targetFolder.id : null,
          folderName: targetFolder ? undefined : folderName.trim() || currentProject?.name || 'Hivemind',
          members: chosenSpecs,
        }),
      );
      onCreated(result);
      onClose();
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="modal-dialog hivemind-dialog"
      aria-labelledby="hivemind-title"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
      data-testid="hivemind-dialog"
    >
      <form className="modal-card hivemind-card" onSubmit={(e) => void submit(e)}>
        <header className="modal-head">
          <div>
            <h2 id="hivemind-title">New Hivemind</h2>
            <p className="muted">
              Creates one chat per chosen AI on your project folder, grouped and ready to huddle.
            </p>
          </div>
          <button type="button" className="ghost icon-only" aria-label="Close" onClick={onClose}>
            <Icon name="x" size={16} />
          </button>
        </header>

        <div className="hivemind-section">
          <label htmlFor="hivemind-project" className="hivemind-label">
            Folder location on disk
          </label>
          <div className="hivemind-folder-row">
            <select
              id="hivemind-project"
              value={projectId ?? ''}
              onChange={(e) => {
                const pid = Number(e.target.value) || null;
                setProjectId(pid);
                if (!targetFolder && pid) {
                  const found = projects.find((p) => p.id === pid);
                  if (found) setFolderName(found.name);
                }
              }}
              data-testid="hivemind-project-select"
            >
              {projects.length === 0 && <option value="">No project folders yet</option>}
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.path})
                </option>
              ))}
            </select>
            <button
              type="button"
              className="secondary"
              disabled={pickingFolder}
              onClick={() => void pickDiskFolder()}
              data-testid="hivemind-pick-folder"
            >
              <Icon name="folder" size={14} />
              {pickingFolder ? 'Choosing...' : 'Choose folder...'}
            </button>
          </div>
          {currentProject && <div className="hivemind-path muted">{currentProject.path}</div>}
        </div>

        {!targetFolder && (
          <div className="hivemind-section">
            <label htmlFor="hivemind-folder-name" className="hivemind-label">
              Sidebar folder name
            </label>
            <input
              id="hivemind-folder-name"
              type="text"
              value={folderName}
              onChange={(e) => setFolderName(e.target.value)}
              placeholder={currentProject?.name || 'My project'}
              maxLength={60}
              data-testid="hivemind-folder-name"
            />
          </div>
        )}

        <div className="hivemind-section">
          <div className="hivemind-models-head">
            <span className="hivemind-label">
              Models to include ({chosenSpecs.length} of {choices.length} selected)
            </span>
            <div className="hivemind-quick">
              <button
                type="button"
                className="ghost small"
                onClick={() => setSelected(new Set(choices.map((c) => c.key)))}
              >
                Select all
              </button>
              <button
                type="button"
                className="ghost small"
                onClick={() => {
                  const defaults = choices.filter((c) => c.defaultOn).map((c) => c.key);
                  setSelected(new Set(defaults.length ? defaults : choices.slice(0, 3).map((c) => c.key)));
                }}
              >
                Default mix
              </button>
            </div>
          </div>

          {choices.length === 0 ? (
            <p className="muted">No AI connections or profiles yet. Add one in Settings -&gt; Connect AIs first.</p>
          ) : (
            <ul className="hivemind-model-list" role="group" aria-label="Models in this Hivemind">
              {choices.map((c) => {
                const on = selected.has(c.key);
                return (
                  <li key={c.key}>
                    <label className={`hivemind-model-row${on ? ' on' : ''}`}>
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={() => toggle(c.key)}
                        data-testid={`hivemind-model-${c.key}`}
                      />
                      <span className="hivemind-model-icon">
                        {c.provider === 'api' && c.icon && c.color ? (
                          <ProfileGlyph icon={c.icon as never} color={c.color} size={16} />
                        ) : (
                          <ModelIcon provider={c.provider} size={16} />
                        )}
                      </span>
                      <span className="hivemind-model-meta">
                        <strong>{c.label}</strong>
                        <small className="muted">{c.sub}</small>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <footer className="modal-foot">
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            className="primary"
            disabled={busy || !projectId || chosenSpecs.length === 0}
            data-testid="hivemind-submit"
          >
            {busy ? 'Creating...' : `Create Hivemind (${chosenSpecs.length})`}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
