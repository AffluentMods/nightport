// New team dialog (a "Hivemind" in the code): always available from the sidebar, Home, a folder's menu and the Crew page.
// Lets you choose a folder location on disk (existing project or browse for a new one) and either set
// up a team there (a lead that hands out the work, and the chats that build it) or make one chat for
// each chosen AI (defaults to 1 of each connected model, always editable).
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Chat, Project, ProjectFolder } from '../../electron/shared/types';
import type { TrioAccount } from '../../electron/chat/trio';
import { api, unwrap } from '../api';
import { useModelChoices } from '../modelChoices';
import { useRecording } from '../recording';
import { canJoin, defaultTeam, gameTeam, jobsOf, saveTeam, savedTeam, teamOf, toSeat, useTeams } from '../teams';
import { Icon, ModelIcon } from './Icon';
import { useSafeClose } from './useSafeClose';
import { ProfileGlyph } from './ProfileGlyph';
import { TeamRules, TeamSetup, type TeamDraft, type TeamRulesDraft } from './TeamSetup';
import { Select } from './Select';

/** A team (one leads, the others build), or one separate chat per AI. */
export type HivemindKind = 'team' | 'each';

const KINDS: { id: HivemindKind; title: string; sub: string }[] = [
  {
    id: 'team',
    title: 'Team with a lead',
    sub: 'The lead plans, hands out parts and checks results. You talk to the lead.',
  },
  { id: 'each', title: 'One chat per AI', sub: 'Separate chats on the same folder, ready to huddle any time.' },
];

export function HivemindDialog({
  projects,
  initialProjectId,
  targetFolder,
  initialKind,
  isGame,
  onSetGameProfile,
  claudeAccounts,
  onCreated,
  onProjectAdded,
  onClose,
}: {
  projects: Project[];
  initialProjectId?: number | null;
  targetFolder?: ProjectFolder | null;
  /** Opened for one of the two; else a game starts with a team, the rest with one chat per AI. */
  initialKind?: HivemindKind;
  isGame?(projectId: number): boolean;
  onSetGameProfile(projectId: number, on: boolean): Promise<void>;
  claudeAccounts: TrioAccount[];
  onCreated(result: { folder: ProjectFolder; chats: Chat[] }): void;
  onProjectAdded(project: Project): void;
  onClose(): void;
}) {
  const { redactor: rec } = useRecording();
  const { choices, connected } = useModelChoices(claudeAccounts);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [projectId, setProjectId] = useState<number | null>(() => initialProjectId ?? projects[0]?.id ?? null);
  const [folderName, setFolderName] = useState(
    () => targetFolder?.name ?? projects.find((p) => p.id === (initialProjectId ?? projects[0]?.id))?.name ?? '',
  );
  const [busy, setBusy] = useState(false);
  const [pickingFolder, setPickingFolder] = useState(false);
  /** What went wrong, said in here: a message behind this dialog can't be read. */
  const [error, setError] = useState<string | null>(null);
  const said = (e: unknown) => setError(e instanceof Error ? e.message : String(e));
  /** A game by its profile, the engine's files in its folder, or the switch in here: kept with Create, not before. */
  const [engineIn, setEngineIn] = useState<number | null>(null);
  const [gamePicked, setGamePicked] = useState<Record<number, boolean>>({});
  useEffect(() => {
    if (projectId === null) return;
    let live = true;
    void unwrap(api.games.status({ projectId }))
      .then((s) => live && s.info && setEngineIn(projectId))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [projectId]);
  const hasEngine = projectId !== null && engineIn === projectId;
  const gameNow = projectId !== null && isGame?.(projectId) === true;
  const game = hasEngine || (projectId !== null && (gamePicked[projectId] ?? gameNow));
  const [kindPicked, setKind] = useState<HivemindKind | null>(initialKind ?? null);
  const kind: HivemindKind = kindPicked ?? (game ? 'team' : 'each');
  const [goal, setGoal] = useState('');
  const { tryClose, dialogProps } = useSafeClose(dialogRef, {
    losing: goal.trim() ? 'what you wrote for the team' : null,
    busy,
    close: onClose,
  });
  useEffect(() => {
    const d = dialogRef.current;
    if (d && !d.open) d.showModal();
    return () => {
      if (d?.open) d.close();
    };
  }, []);

  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  /** Until I tick something myself, the default mix follows what turns out to be connected. */
  const mine = useRef(false);
  const defaultMix = useMemo(() => {
    const usable = choices.filter((c) => connected[c.key] !== false);
    const picked = usable.filter((c) => c.defaultOn);
    return new Set((picked.length ? picked : usable.slice(0, 3)).map((c) => c.key));
  }, [choices, connected]);
  useEffect(() => {
    if (!mine.current) setSelected(defaultMix);
  }, [defaultMix]);

  const choose = (next: Set<string>) => {
    mine.current = true;
    setSelected(next);
  };
  const toggle = (key: string) => {
    const next = new Set(selected);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    choose(next);
  };

  // The team's places. Its chats can be ones this project has already.
  const teams = useTeams();
  const [projectChats, setProjectChats] = useState<{ projectId: number; list: Chat[] } | null>(null);
  useEffect(() => {
    if (projectId === null) return;
    let live = true;
    void unwrap(api.chats.list({ projectId }))
      .then((list) => live && setProjectChats({ projectId, list }))
      .catch(() => live && setProjectChats({ projectId, list: [] }));
    return () => {
      live = false;
    };
  }, [projectId]);
  const seatChats = useMemo(
    () =>
      (projectChats?.projectId === projectId ? projectChats.list : [])
        .filter((c) => canJoin(c.provider) && c.helperOf === null && !c.worktreePath && !teamOf(teams, c.id))
        .sort((a, b) => (a.listOrd ?? -1) - (b.listOrd ?? -1)),
    [projectChats, projectId, teams],
  );
  /** The team I saved for the next one. A folder that has chats of its own starts with those. */
  const [forgot, setForgot] = useState(0);
  const saved = useMemo(
    () => savedTeam(new Set(choices.map((c) => c.key)), game),
    [choices, forgot, game], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const [savedNow, setSavedNow] = useState(false);
  const defaultDraft = useMemo<TeamDraft>(() => {
    const here = targetFolder ? seatChats.filter((c) => c.listFolderId === targetFolder.id) : [];
    if (saved && here.length < 2) return { lead: saved.lead, builders: saved.builders };
    const models = choices.map((c) => ({ key: c.key, provider: c.provider, off: connected[c.key] === false }));
    const usual = defaultTeam(models, here);
    if (game) return { lead: usual.lead, builders: gameTeam(usual, models) };
    // The last of the new ones tests what the others build.
    const n = usual.builders.length;
    return {
      lead: usual.lead,
      builders: usual.builders.map((seat, i) => ({
        seat,
        role: n > 2 && i === n - 1 && seat.startsWith('new:') ? 'tester' : 'builder',
      })),
    };
  }, [choices, connected, seatChats, targetFolder, saved, game]);
  const [rulesPicked, setRules] = useState<TeamRulesDraft | null>(null);
  const rules: TeamRulesDraft = rulesPicked ?? {
    planFirst: saved?.planFirst ?? true,
    ideas: saved?.ideas ?? true,
    stopAt: saved?.stopAt ?? null,
  };
  /** Until I change a place myself, it follows what turns out to be connected. A game has a team of its own. */
  const [draftPicked, setDraft] = useState<{ projectId: number | null; game: boolean; draft: TeamDraft } | null>(null);
  const draft = draftPicked?.projectId === projectId && draftPicked.game === game ? draftPicked.draft : defaultDraft;
  const teamReady = Boolean(draft.lead) && draft.builders.length > 0 && draft.builders.every((b) => b.seat);
  /** Only places for new chats can be kept for another project. */
  const canSave = teamReady && [draft.lead, ...draft.builders.map((b) => b.seat)].every((s) => s.startsWith('new:'));

  const pickDiskFolder = async () => {
    setPickingFolder(true);
    setError(null);
    try {
      const picked = await unwrap(api.projects.pickFolder());
      if (!picked) return;
      const added = await unwrap(api.projects.add({ path: picked }));
      onProjectAdded(added);
      setProjectId(added.id);
      if (!targetFolder) setFolderName(added.name);
    } catch (e) {
      said(e);
    } finally {
      setPickingFolder(false);
    }
  };

  const chosenSpecs = choices.filter((c) => selected.has(c.key)).map((c) => c.spec);
  const currentProject = projects.find((p) => p.id === projectId) ?? null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId) {
      setError('Choose a project folder first.');
      return;
    }
    if (kind === 'each' && chosenSpecs.length === 0) {
      setError('Pick at least one AI.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      // What the switch says goes with the team, so it starts with a game's rules and checks (or without).
      if (!hasEngine && game !== gameNow) await onSetGameProfile(projectId, game);
      const folder = {
        projectId,
        folderId: targetFolder ? targetFolder.id : null,
        folderName: targetFolder ? undefined : folderName.trim() || currentProject?.name || 'Hivemind',
      };
      if (kind === 'team') {
        const specs = new Map(choices.map((c) => [c.key, c.spec]));
        const [lead, ...builders] = [draft.lead, ...draft.builders.map((b) => b.seat)].map((k) => toSeat(k, specs));
        if (!lead || builders.some((b) => !b)) throw new Error('Choose who leads and who builds.');
        onCreated(
          await unwrap(
            api.teams.create({
              ...folder,
              lead,
              builders: builders.filter((b) => b !== null),
              jobs: jobsOf(draft.builders.map((b) => b.role)),
              ...rules,
              goal: goal.trim() || undefined,
            }),
          ),
        );
      } else {
        onCreated(await unwrap(api.projectFolders.createHivemind({ ...folder, members: chosenSpecs })));
      }
      onClose();
    } catch (err) {
      said(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="modal-dialog hivemind-dialog"
      aria-labelledby="hivemind-title"
      {...dialogProps}
      data-testid="hivemind-dialog"
    >
      <form className="modal-card hivemind-card" onSubmit={(e) => void submit(e)}>
        <header className="modal-head">
          <div>
            <h2 id="hivemind-title">New team</h2>
            <p className="muted">Several AIs on one project folder, together in the sidebar.</p>
          </div>
          <button type="button" className="ghost icon-only" aria-label="Close" onClick={tryClose}>
            <Icon name="x" size={16} />
          </button>
        </header>

        <div className="hivemind-body">
          <div className="hivemind-kinds" role="radiogroup" aria-label="What to set up">
            {KINDS.map((k) => (
              <label key={k.id} className={`hivemind-kind${kind === k.id ? ' on' : ''}`}>
                <input
                  type="radio"
                  name="hivemind-kind"
                  checked={kind === k.id}
                  onChange={() => setKind(k.id)}
                  data-testid={`hivemind-kind-${k.id}`}
                />
                <span className="hivemind-model-meta">
                  <strong>{k.title}</strong>
                  <small className="muted">{k.sub}</small>
                </span>
              </label>
            ))}
          </div>

          {kind === 'team' && (
            <div className="hivemind-section">
              <label htmlFor="team-goal" className="hivemind-label">
                What should the team finish? (optional)
              </label>
              <textarea
                id="team-goal"
                rows={3}
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
                placeholder="Goes to the lead as your first message. You can also write to it later."
                maxLength={20000}
                data-testid="team-goal"
              />
            </div>
          )}

          <div className="hivemind-section">
            <label htmlFor="hivemind-project" className="hivemind-label">
              Project folder
            </label>
            <div className="hivemind-folder-row">
              <Select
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
                    {rec.name(p.name)}
                  </option>
                ))}
              </Select>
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
            {currentProject && <div className="hivemind-path muted">{rec.path(currentProject.path)}</div>}
            {projectId !== null && (
              <label className="team-ideas">
                <span>
                  <strong>Game project</strong>
                  <small className="muted">
                    {hasEngine
                      ? "There is a game engine's project in this folder, so it gets game roles and checks."
                      : 'This folder is a game: the team gets game roles and checks, also while the folder is still empty.'}
                  </small>
                </span>
                <input
                  type="checkbox"
                  role="switch"
                  className="switch"
                  checked={game}
                  disabled={busy || hasEngine}
                  onChange={(e) => {
                    setGamePicked({ ...gamePicked, [projectId]: e.target.checked });
                    if (e.target.checked) setKind('team');
                    setSavedNow(false);
                  }}
                  data-testid="hivemind-game-toggle"
                />
              </label>
            )}
          </div>

          {!targetFolder && (
            <div className="hivemind-section">
              <label htmlFor="hivemind-folder-name" className="hivemind-label">
                Name in the sidebar
              </label>
              <input
                id="hivemind-folder-name"
                className="text-input"
                type="text"
                value={rec.on ? rec.name(folderName) : folderName}
                readOnly={rec.on}
                title={rec.on ? 'Turn off recording mode to rename' : undefined}
                onChange={(e) => {
                  if (!rec.on) setFolderName(e.target.value);
                }}
                placeholder={rec.name(currentProject?.name) || 'My project'}
                maxLength={60}
                data-testid="hivemind-folder-name"
              />
            </div>
          )}

          {kind === 'team' ? (
            <>
              <TeamSetup
                draft={draft}
                onDraft={(next) => {
                  setDraft({ projectId, game, draft: next });
                  setSavedNow(false);
                }}
                choices={choices}
                connected={connected}
                chats={seatChats}
              />
              <TeamRules
                rules={rules}
                onRules={(next) => {
                  setRules(next);
                  setSavedNow(false);
                }}
              />
            </>
          ) : (
            <div className="hivemind-section">
              <div className="hivemind-models-head">
                <span className="hivemind-label">
                  AIs to include ({chosenSpecs.length} of {choices.length})
                </span>
                <div className="hivemind-quick">
                  <button
                    type="button"
                    className="ghost small"
                    onClick={() => choose(new Set(choices.map((c) => c.key)))}
                  >
                    Select all
                  </button>
                  <button type="button" className="ghost small" onClick={() => choose(defaultMix)}>
                    Default mix
                  </button>
                </div>
              </div>

              {choices.length === 0 ? (
                <p className="muted">No AI connections or profiles yet. Add one in Settings, AIs and accounts first.</p>
              ) : (
                <ul className="hivemind-model-list" role="group" aria-label="AIs to include">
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
                          {connected[c.key] === false && (
                            <span className="hivemind-off" data-testid={`hivemind-off-${c.key}`}>
                              Not connected
                            </span>
                          )}
                        </label>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </div>

        {error && (
          <p className="create-job-error" role="alert" data-testid="hivemind-error">
            {error}
          </p>
        )}
        <footer className="modal-foot">
          {kind === 'team' && (
            <span className="hivemind-keep">
              <button
                type="button"
                className="ghost small"
                disabled={!canSave || savedNow}
                title={canSave ? 'The next team starts like this one' : 'Only new chats can be saved for another team'}
                onClick={() => {
                  saveTeam({ lead: draft.lead, builders: draft.builders, ...rules }, game);
                  setSavedNow(true);
                }}
                data-testid="team-save"
              >
                {savedNow ? 'Saved for next time' : 'Save for next time'}
              </button>
              {saved && (
                <button
                  type="button"
                  className="ghost small"
                  onClick={() => {
                    saveTeam(null, game);
                    setForgot((n) => n + 1);
                    setDraft(null);
                    setRules(null);
                    setSavedNow(false);
                  }}
                  title="Forgets the team you saved"
                  data-testid="team-usual"
                >
                  Back to the usual team
                </button>
              )}
            </span>
          )}
          <button type="button" className="secondary" onClick={tryClose}>
            Cancel
          </button>
          <button
            type="submit"
            className="primary"
            disabled={busy || !projectId || (kind === 'team' ? !teamReady : chosenSpecs.length === 0)}
            data-testid="hivemind-submit"
          >
            {busy
              ? 'Creating...'
              : kind === 'team'
                ? `Create team of ${draft.builders.length + 1}`
                : `Create ${chosenSpecs.length} ${chosenSpecs.length === 1 ? 'chat' : 'chats'}`}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
