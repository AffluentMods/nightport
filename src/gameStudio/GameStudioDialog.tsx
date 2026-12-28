// Compact, accessible dialog for Game Studio setup, project conversion, selective upgrades, and rollback.
// Consumes the GameStudioClient interface so unit tests run with mocked data and runtime binds to IPC cleanly.
import { WorkspaceChecks } from './WorkspaceChecks';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TrioAccount } from '../../electron/chat/trio';
import type { Project } from '../../electron/shared/types';
import { useModelChoices } from '../modelChoices';
import { useRedactor } from '../recording';
import { formatWhen } from '../format';
import { canJoin } from '../teams';
import { confirmDialog } from '../components/ConfirmDialog';
import { Icon, ModelIcon } from '../components/Icon';
import { Select } from '../components/Select';
import { useSafeClose } from '../components/useSafeClose';
import { defaultGameStudioClient } from './client';
import {
  CHANGE_KIND_LABELS,
  PreviewCoordinator,
  applyBulkSelection,
  buildApplyPayload,
  canSelectChange,
  collectRetainedCustomizations,
  engineLabel,
  formatStudioVersion,
  initialChatAssignments,
  knowledgeLayerLabel,
  knowledgeWords,
  normalizeWorkspaces,
  partitionChanges,
  partitionPreviewBuckets,
  previewInputsKey,
  reconcileSelectionOnPreview,
  rolesForWorkspaces,
  runStateLabel,
  selectedCreateSeats,
  summarizeApplied,
  summarizeRollback,
  summarizeWorkspaceCapabilities,
  toggleWorkspaceSelection,
  workspaceTitles,
} from './model';
import {
  STUDIO_MODES,
  STUDIO_MODE_INFO,
  WORKSPACES,
  studioRole,
  type GameStudioClient,
  type StudioApplied,
  type StudioMode,
  type StudioPreview,
  type StudioRoleId,
  type StudioRollback,
  type StudioRun,
  type StudioSeat,
  type StudioStatus,
  type WorkspaceId,
} from './types';
import './game-studio.css';

export interface GameStudioDialogProps {
  project: Project;
  /** Optional full project list so onboarding opened globally can switch target project in place. */
  projects?: readonly Project[];
  onSwitchProject?(projectId: number): void;
  requestedProfiles?: WorkspaceId[];
  initialStatus?: StudioStatus | null;
  claudeAccounts?: TrioAccount[];
  client?: GameStudioClient;
  onChanged?(status: StudioStatus): void;
  /** Opens a chat with these words ready in its box. Nothing is sent. */
  onAskLead?(chatId: number, words: string): void;
  onClose(): void;
}

/** What waits in the lead's box: the report itself goes along with it (electron/games/studio.ts, tellChanged). */
export const ASK_LEAD_WORDS =
  "This project's workspace setup just changed. Go through all of it: compare it with the plan, the saved decisions, " +
  'the custom roles and the open tasks, then tell me what is missing and what you would do next. ' +
  "Don't change files or hand out tasks until I say so.";

function makeRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `gs-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function seatFromSpec(spec: {
  provider: StudioSeat['provider'];
  claudeAccount?: string | null;
  codexAccount?: string | null;
  profileId?: string | null;
}): StudioSeat {
  return {
    provider: spec.provider,
    ...(spec.claudeAccount ? { claudeAccount: spec.claudeAccount } : {}),
    ...(spec.codexAccount ? { codexAccount: spec.codexAccount } : {}),
    ...(spec.profileId ? { profileId: spec.profileId } : {}),
  };
}

export function GameStudioDialog({
  project,
  projects,
  onSwitchProject,
  initialStatus,
  requestedProfiles,
  claudeAccounts = [],
  client = defaultGameStudioClient,
  onChanged,
  onAskLead,
  onClose,
}: GameStudioDialogProps) {
  const rec = useRedactor();
  const { choices, connected } = useModelChoices(claudeAccounts);
  const joinableChoices = useMemo(() => choices.filter((c) => canJoin(c.provider)), [choices]);
  const defaultChoice = useMemo(
    () => joinableChoices.find((c) => connected[c.key] !== false) ?? joinableChoices[0] ?? null,
    [joinableChoices, connected],
  );

  const dialogRef = useRef<HTMLDialogElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<StudioMode>(() => initialStatus?.mode ?? 'studio');
  const [workspaces, setWorkspaces] = useState<WorkspaceId[]>(() =>
    normalizeWorkspaces(requestedProfiles ?? initialStatus?.workspaces),
  );
  const [preview, setPreview] = useState<StudioPreview | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [runs, setRuns] = useState<StudioRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [assignments, setAssignments] = useState<Record<number, StudioRoleId | null>>({});
  const [createSeatKeys, setCreateSeatKeys] = useState<Record<string, string>>({});

  const [showChats, setShowChats] = useState(false);
  const [showSpecialists, setShowSpecialists] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

  const [applied, setApplied] = useState<StudioApplied | null>(null);
  const [rollbackPreview, setRollbackPreview] = useState<{ run: StudioRun; dry: StudioRollback } | null>(null);
  const [rolledBack, setRolledBack] = useState<StudioRollback | null>(null);

  const assignmentsEdited = useRef(false);
  const workspacesEdited = useRef(Boolean(requestedProfiles?.length));
  /** User-toggled ticks by change id, preserved across debounced preview refreshes and bulk actions. */
  const touchedTicks = useRef<Map<string, boolean>>(new Map());

  const { tryClose, dialogProps } = useSafeClose(dialogRef, {
    losing: null,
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

  const createSeats = useMemo<Record<string, StudioSeat>>(() => {
    const map: Record<string, StudioSeat> = {};
    for (const [roleId, choiceKey] of Object.entries(createSeatKeys)) {
      const choice = joinableChoices.find((c) => c.key === choiceKey);
      if (choice) map[roleId] = seatFromSpec(choice.spec);
    }
    return map;
  }, [createSeatKeys, joinableChoices]);

  const loadHistory = useCallback(async () => {
    try {
      const list = await client.history(project.id);
      setRuns(list);
    } catch {
      // History is secondary to preview; leave empty on failure.
    }
  }, [client, project.id]);

  interface PreviewJob {
    mode: StudioMode;
    workspaces?: WorkspaceId[];
    assignments?: Record<number, StudioRoleId | null>;
    seats: Record<string, StudioSeat>;
    preserveSelection: boolean;
  }

  const latestDeps = useRef({ client, projectId: project.id });
  latestDeps.current = { client, projectId: project.id };

  const coordinatorRef = useRef<PreviewCoordinator<PreviewJob, StudioPreview> | null>(null);
  if (!coordinatorRef.current) {
    coordinatorRef.current = new PreviewCoordinator<PreviewJob, StudioPreview>(
      (job) => {
        const assignmentList = job.assignments
          ? Object.entries(job.assignments).map(([chatId, roleId]) => ({ chatId: Number(chatId), roleId }))
          : undefined;
        const createList = Object.entries(job.seats).map(([roleId, seat]) => ({
          roleId: roleId as StudioRoleId,
          seat,
        }));
        const deps = latestDeps.current;
        return deps.client.preview({
          projectId: deps.projectId,
          mode: job.mode,
          ...(job.workspaces && job.workspaces.length > 0 ? { workspaces: job.workspaces } : {}),
          ...(assignmentList ? { assignments: assignmentList } : {}),
          ...(createList.length > 0 ? { create: createList } : {}),
        });
      },
      {
        onPendingChange: (pending) => {
          setLoading(pending);
          if (pending) setError(null);
        },
        onResult: (next, job) => {
          const resolvedAssignments =
            !job.assignments && !assignmentsEdited.current ? initialChatAssignments(next) : (job.assignments ?? {});
          const resolvedWorkspaces =
            job.workspaces ?? normalizeWorkspaces(next.workspaces ?? next.status.workspaces ?? []);
          setPreview(next);
          setLoadedKey(previewInputsKey(next.mode, resolvedAssignments, job.seats, resolvedWorkspaces));
          setSelectedIds((cur) =>
            reconcileSelectionOnPreview(next, cur, touchedTicks.current, job.seats, job.preserveSelection),
          );
          if (!job.workspaces && !workspacesEdited.current) {
            setWorkspaces(resolvedWorkspaces);
          }
          if (!job.assignments && !assignmentsEdited.current) {
            setAssignments(resolvedAssignments);
            if (next.chats.some((c) => !c.roleId && c.suggestion)) {
              setShowChats(true);
            }
          }
        },
        onError: (e) => {
          setPreview(null);
          setLoadedKey(null);
          setError(e instanceof Error ? e.message : String(e));
        },
      },
      180,
    );
  }

  useEffect(() => {
    const coord = coordinatorRef.current;
    return () => {
      coord?.dispose();
    };
  }, []);

  const loadPreviewNow = useCallback(
    (
      nextMode: StudioMode,
      nextAssignments?: Record<number, StudioRoleId | null>,
      nextSeatMap: Record<string, StudioSeat> = {},
      preserveSelection = false,
      nextWorkspaces?: WorkspaceId[],
    ) => {
      return (
        coordinatorRef.current?.runNow({
          mode: nextMode,
          workspaces: nextWorkspaces,
          assignments: nextAssignments,
          seats: nextSeatMap,
          preserveSelection,
        }) ?? Promise.resolve()
      );
    },
    [],
  );

  const schedulePreview = useCallback(
    (
      nextMode: StudioMode,
      nextAssignments?: Record<number, StudioRoleId | null>,
      nextSeatMap: Record<string, StudioSeat> = {},
      preserveSelection = true,
      nextWorkspaces?: WorkspaceId[],
    ) => {
      coordinatorRef.current?.schedule({
        mode: nextMode,
        workspaces: nextWorkspaces,
        assignments: nextAssignments,
        seats: nextSeatMap,
        preserveSelection,
      });
    },
    [],
  );

  const activeCreateSeats = useMemo(
    () => selectedCreateSeats(preview?.changes ?? [], selectedIds, createSeats),
    [preview, selectedIds, createSeats],
  );

  const explicitWorkspaces = workspacesEdited.current || workspaces.length > 0 ? workspaces : undefined;

  useEffect(() => {
    void loadPreviewNow(
      mode,
      assignmentsEdited.current ? assignments : undefined,
      activeCreateSeats,
      false,
      workspacesEdited.current ? workspaces : undefined,
    );
    void loadHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadHistory, loadPreviewNow, mode]);

  const effectiveWorkspaces = useMemo(
    () => normalizeWorkspaces(workspaces.length > 0 ? workspaces : (preview?.workspaces ?? preview?.status.workspaces)),
    [workspaces, preview],
  );
  const wsCapabilities = useMemo(() => summarizeWorkspaceCapabilities(effectiveWorkspaces), [effectiveWorkspaces]);
  const detectedById = useMemo(() => new Map((preview?.detected ?? []).map((d) => [d.id, d.reason])), [preview]);

  const currentInputsKey = useMemo(
    () => previewInputsKey(mode, assignments, activeCreateSeats, effectiveWorkspaces),
    [mode, assignments, activeCreateSeats, effectiveWorkspaces],
  );
  const previewMatchesInputs = Boolean(preview && !loading && loadedKey === currentInputsKey && preview.mode === mode);

  const { supported: supportedChanges, unsupported: unsupportedChanges } = useMemo(
    () => partitionChanges(preview?.changes ?? []),
    [preview],
  );

  const selectableChanges = useMemo(
    () => supportedChanges.filter((ch) => canSelectChange(ch, activeCreateSeats).ok),
    [supportedChanges, activeCreateSeats],
  );

  const selectedCount = useMemo(
    () => selectableChanges.filter((ch) => selectedIds.has(ch.id)).length,
    [selectableChanges, selectedIds],
  );

  const previewBuckets = useMemo(() => partitionPreviewBuckets(supportedChanges), [supportedChanges]);
  const retainedCustomizations = useMemo(
    () => (preview ? collectRetainedCustomizations(preview, (s) => rec.name(s)) : []),
    [preview, rec],
  );
  const packById = useMemo(() => new Map((preview?.status.packs ?? []).map((p) => [p.id, p])), [preview]);

  const createChanges = useMemo(() => (preview?.changes ?? []).filter((c) => c.kind === 'create'), [preview]);

  const toggleChange = (id: string) => {
    setSelectedIds((cur) => {
      const next = new Set(cur);
      const want = !next.has(id);
      touchedTicks.current.set(id, want);
      if (want) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const toggleWorkspace = (id: WorkspaceId) => {
    workspacesEdited.current = true;
    const nextWs = toggleWorkspaceSelection(effectiveWorkspaces, id);
    setWorkspaces(nextWs);
    // Drop draft choices outside the new stack. Saved jobs are retained even across profile changes.
    const allowed = new Set(rolesForWorkspaces(nextWs).map((r) => r.id));
    const nextAssignments = { ...assignments };
    for (const c of preview?.chats ?? []) {
      const proposed = nextAssignments[c.chatId];
      if (proposed && !allowed.has(proposed)) nextAssignments[c.chatId] = c.roleId;
    }
    const nextSeats = { ...activeCreateSeats };
    for (const id of Object.keys(nextSeats)) {
      if (!allowed.has(id as StudioRoleId)) {
        delete nextSeats[id];
        touchedTicks.current.set('create:' + id, false);
      }
    }
    setAssignments(nextAssignments);
    schedulePreview(mode, assignmentsEdited.current ? nextAssignments : undefined, nextSeats, true, nextWs);
  };

  const changeChatRole = (chatId: number, roleId: StudioRoleId | null) => {
    assignmentsEdited.current = true;
    const next = { ...assignments, [chatId]: roleId };
    setAssignments(next);
    schedulePreview(mode, next, activeCreateSeats, true, explicitWorkspaces);
  };

  const applyRecommendations = () => {
    if (!preview) return;
    assignmentsEdited.current = true;
    const next: Record<number, StudioRoleId | null> = {};
    for (const c of preview.chats) {
      next[c.chatId] = c.suggestion?.roleId ?? c.roleId ?? null;
    }
    setAssignments(next);
    schedulePreview(mode, next, activeCreateSeats, true, explicitWorkspaces);
  };

  const clearAssignments = () => {
    if (!preview) return;
    assignmentsEdited.current = true;
    const next: Record<number, StudioRoleId | null> = {};
    for (const c of preview.chats) {
      next[c.chatId] = null;
    }
    setAssignments(next);
    schedulePreview(mode, next, activeCreateSeats, true, explicitWorkspaces);
  };

  const seatsFromKeys = (keys: Record<string, string>): Record<string, StudioSeat> => {
    const map: Record<string, StudioSeat> = {};
    for (const [roleId, choiceKey] of Object.entries(keys)) {
      const choice = joinableChoices.find((c) => c.key === choiceKey);
      if (choice) map[roleId] = seatFromSpec(choice.spec);
    }
    return map;
  };

  const toggleCreateSpecialist = (changeId: string, roleId: StudioRoleId, checked: boolean) => {
    let nextKeys = createSeatKeys;
    if (checked && !createSeatKeys[roleId] && defaultChoice) {
      nextKeys = { ...createSeatKeys, [roleId]: defaultChoice.key };
      setCreateSeatKeys(nextKeys);
    }
    touchedTicks.current.set(changeId, checked);
    const nextSelected = new Set(selectedIds);
    if (checked) nextSelected.add(changeId);
    else nextSelected.delete(changeId);
    setSelectedIds(nextSelected);
    // Send ONLY currently selected create seats to preview so unticked roles never pull in dependent packs.
    const nextActiveSeats = selectedCreateSeats(preview?.changes ?? [], nextSelected, seatsFromKeys(nextKeys));
    schedulePreview(
      mode,
      assignmentsEdited.current ? assignments : undefined,
      nextActiveSeats,
      true,
      explicitWorkspaces,
    );
  };

  const pickSpecialistSeat = (changeId: string, roleId: StudioRoleId, choiceKey: string) => {
    const nextKeys = { ...createSeatKeys };
    const wasSelected = selectedIds.has(changeId);
    let nextSelected = selectedIds;
    if (choiceKey) {
      nextKeys[roleId] = choiceKey;
    } else {
      delete nextKeys[roleId];
      if (wasSelected) {
        touchedTicks.current.set(changeId, false);
        nextSelected = new Set(selectedIds);
        nextSelected.delete(changeId);
        setSelectedIds(nextSelected);
      }
    }
    setCreateSeatKeys(nextKeys);
    // Convenience seat choice for an unticked specialist stays local until ticked.
    if (wasSelected) {
      const nextActiveSeats = selectedCreateSeats(preview?.changes ?? [], nextSelected, seatsFromKeys(nextKeys));
      schedulePreview(
        mode,
        assignmentsEdited.current ? assignments : undefined,
        nextActiveSeats,
        true,
        explicitWorkspaces,
      );
    }
  };

  const missingWorkspace = preview?.changes.some((c) => c.id === 'workspaces') && !selectedIds.has('workspaces');
  const handleApply = async () => {
    if (!preview || missingWorkspace || !previewMatchesInputs || busy || selectedCount === 0) return;
    setBusy(true);
    setError(null);
    setRolledBack(null);
    setRollbackPreview(null);
    try {
      const payload = buildApplyPayload(
        preview,
        makeRequestId(),
        selectedIds,
        assignments,
        activeCreateSeats,
        effectiveWorkspaces,
      );
      if (payload.changes.length === 0) {
        setError('Select at least one supported change to apply.');
        return;
      }
      const res = await client.apply(payload);
      setApplied(res);
      onChanged?.(res.status);
      await loadHistory();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleLater = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const st = await client.later(project.id);
      onChanged?.(st);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handlePreviewRollback = async (run: StudioRun) => {
    if (busy || !run.canRollBack) return;
    setBusy(true);
    setError(null);
    try {
      const dry = await client.rollback({ projectId: project.id, runId: run.id, dry: true });
      setRollbackPreview({ run, dry });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmRollback = async () => {
    if (!rollbackPreview || busy) return;
    const ok = await confirmDialog({
      title: 'Roll back this workspace setup?',
      body: 'Restores only the studio settings and unchanged files from this run. Any chats, messages, custom edits, or files changed afterward stay untouched.',
      confirm: 'Roll back',
      cancel: 'Keep current setup',
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      const res = await client.rollback({ projectId: project.id, runId: rollbackPreview.run.id, dry: false });
      setRolledBack(res);
      setRollbackPreview(null);
      setApplied(null);
      onChanged?.(res.status);
      assignmentsEdited.current = false;
      workspacesEdited.current = false;
      touchedTicks.current.clear();
      setCreateSeatKeys({});
      setAssignments({});
      setWorkspaces(res.status.workspaces ?? []);
      const restored = res.status.mode ?? 'studio';
      setMode(restored);
      if (restored === mode) await Promise.all([loadPreviewNow(restored, undefined, {}, false), loadHistory()]);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleRollbackJustApplied = async () => {
    if (!applied?.runId || busy) return;
    const match = runs.find((r) => r.id === applied.runId) ?? {
      id: applied.runId,
      kind: preview?.kind === 'upgrade' ? ('upgrade' as const) : ('setup' as const),
      at: Date.now(),
      mode: applied.status.mode ?? mode,
      state: 'applied' as const,
      outcomes: applied.outcomes,
      canRollBack: true,
    };
    await handlePreviewRollback(match);
  };

  // What came of it is at the top, and Apply was pressed further down.
  useEffect(() => {
    if (applied || rolledBack) bodyRef.current?.scrollTo({ top: 0 });
  }, [applied, rolledBack]);

  const appliedSummary = applied ? summarizeApplied(applied) : null;
  const rollbackSummary = rolledBack ? summarizeRollback(rolledBack.outcomes) : null;
  // Once it is applied, the preview is what was there before.
  const packWords = applied ? '' : knowledgeWords(preview);
  const activeWsTitles = workspaceTitles(effectiveWorkspaces);
  const title =
    preview?.kind === 'upgrade'
      ? `Upgrade workspace: ${rec.name(project.name)}`
      : preview?.kind === 'current'
        ? `Workspace setup: ${rec.name(project.name)}`
        : `Set up workspace: ${rec.name(project.name)}`;

  return (
    <dialog
      ref={dialogRef}
      className="modal-dialog gs-dialog"
      aria-labelledby="gs-title"
      {...dialogProps}
      data-testid="game-studio-dialog"
    >
      <div className="modal-card">
        <header className="modal-head">
          <div>
            <h2 id="gs-title">{title}</h2>
            <p className="muted">
              Read-only preview first. Stack development workspaces and choose exact changes; existing chats and custom
              roles stay intact.
            </p>
            {projects && projects.length > 1 && onSwitchProject && (
              <div className="gs-project-picker">
                <label htmlFor="gs-project-select" className="muted small-label">
                  Project
                </label>
                <Select
                  id="gs-project-select"
                  value={project.id}
                  disabled={busy}
                  onChange={(e) => onSwitchProject(Number(e.target.value))}
                  data-testid="gs-project-select"
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {rec.name(p.name)}
                    </option>
                  ))}
                </Select>
              </div>
            )}
          </div>
          <button type="button" className="ghost icon-only" aria-label="Close" onClick={tryClose}>
            <Icon name="x" size={16} />
          </button>
        </header>

        <div className="gs-body" ref={bodyRef}>
          {preview && (
            <div className="gs-meta-strip" data-testid="gs-meta-strip">
              {preview.status.engine ? (
                <span className="gs-meta-pill">{engineLabel(preview.status)}</span>
              ) : activeWsTitles.length > 0 ? (
                <span className="gs-meta-pill">{activeWsTitles.join(' + ')}</span>
              ) : (
                <span className="gs-meta-pill">General project</span>
              )}
              <span>
                {preview.chatCount} existing {preview.chatCount === 1 ? 'chat' : 'chats'}
                {' · '}
                {preview.activeCount} active {preview.activeCount === 1 ? 'agent' : 'agents'}
              </span>
              <span
                className={`gs-meta-pill${preview.status.state === 'upgrade' ? ' is-upgrade' : ''}`}
                data-testid="gs-studio-version"
              >
                {formatStudioVersion(preview.status.version, preview.status.latestVersion)}
              </span>
              {packWords && (
                <span className="gs-meta-pill is-upgrade" data-testid="gs-pack-updates">
                  {packWords}
                </span>
              )}
            </div>
          )}

          {rolledBack && rollbackSummary && (
            <section className="gs-section" aria-label="Rollback result" data-testid="gs-rollback-result">
              <div className={`gs-result-head ${rollbackSummary.failed > 0 ? 'is-bad' : 'is-ok'}`} role="status">
                <div>
                  <strong>{rollbackSummary.headline}</strong>
                  <div className="gs-item-summary">Later chats, messages, and edited files were kept untouched.</div>
                </div>
              </div>
              <ul className="gs-list">
                {rolledBack.outcomes.map((o) => (
                  <li key={o.id}>
                    <div className="gs-item-top">
                      <strong>{o.label}</strong>
                      <span className={`gs-badge is-${o.result === 'done' ? 'applied' : o.result}`}>
                        {o.result === 'done' ? 'restored' : o.result === 'skipped' ? 'kept (changed since)' : o.result}
                      </span>
                    </div>
                    {o.note && <div className="gs-item-summary">{o.note}</div>}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {rollbackPreview && (
            <section className="gs-section" aria-label="Rollback preview" data-testid="gs-rollback-preview">
              <div className="gs-result-head is-warn">
                <div>
                  <strong>Preview rollback ({formatWhen(new Date(rollbackPreview.run.at).toISOString())})</strong>
                  <div className="gs-item-summary">
                    Nothing has been undone yet. Items marked skipped changed later and will stay untouched.
                  </div>
                </div>
                <div className="row-actions">
                  <button
                    type="button"
                    className="ghost small"
                    disabled={busy}
                    onClick={() => setRollbackPreview(null)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="secondary small"
                    disabled={busy}
                    onClick={() => void handleConfirmRollback()}
                    data-testid="gs-confirm-rollback"
                  >
                    Confirm rollback
                  </button>
                </div>
              </div>
              <ul className="gs-list">
                {rollbackPreview.dry.outcomes.map((o) => (
                  <li key={o.id}>
                    <div className="gs-item-top">
                      <strong>{o.label}</strong>
                      <span className={`gs-badge is-${o.result === 'done' ? 'applied' : o.result}`}>
                        {o.result === 'done'
                          ? 'will restore'
                          : o.result === 'skipped'
                            ? 'kept (changed since)'
                            : o.result}
                      </span>
                    </div>
                    {o.note && <div className="gs-item-summary">{o.note}</div>}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {applied && appliedSummary ? (
            <section className="gs-section" aria-label="Update results" data-testid="gs-apply-result">
              <div
                className={`gs-result-head ${
                  appliedSummary.failed > 0
                    ? 'is-bad'
                    : appliedSummary.skipped > 0
                      ? 'is-warn'
                      : appliedSummary.done > 0
                        ? 'is-ok'
                        : ''
                }`}
                role="status"
              >
                <div>
                  <strong data-testid="gs-result-headline">{appliedSummary.headline}</strong>
                  {applied.made.length > 0 && (
                    <div className="gs-item-summary">
                      Created {applied.made.length} new specialist {applied.made.length === 1 ? 'chat' : 'chats'}.
                    </div>
                  )}
                </div>
                {applied.runId && (
                  <button
                    type="button"
                    className="secondary small"
                    disabled={busy}
                    onClick={() => void handleRollbackJustApplied()}
                    data-testid="gs-rollback-applied"
                  >
                    Preview rollback
                  </button>
                )}
              </div>

              {applied.lead && appliedSummary.done > 0 && (
                <div className="gs-result-head" data-testid="gs-lead">
                  <div className="gs-item-summary">
                    <strong>{rec.name(applied.lead.title)}</strong> leads this project. It gets a full report of these
                    changes with your next message.
                  </div>
                  {onAskLead && (
                    <button
                      type="button"
                      className="secondary small"
                      disabled={busy}
                      onClick={() => {
                        onAskLead(applied.lead!.chatId, ASK_LEAD_WORDS);
                        onClose();
                      }}
                      data-testid="gs-ask-lead"
                    >
                      Ask it to go through them
                    </button>
                  )}
                </div>
              )}

              <ul className="gs-list">
                {applied.outcomes.map((o) => (
                  <li key={o.id} data-testid={`gs-outcome-${o.id}`}>
                    <div className="gs-item-top">
                      <strong>{o.label}</strong>
                      <span className={`gs-badge is-${o.result === 'done' ? 'applied' : o.result}`}>{o.result}</span>
                    </div>
                    {o.note && <div className="gs-item-summary">{o.note}</div>}
                  </li>
                ))}
              </ul>
            </section>
          ) : (
            <>
              <section className="gs-section" aria-label="Development workspaces" data-testid="gs-workspaces-section">
                <div className="gs-section-head">
                  <h3>
                    Development workspaces{' '}
                    {effectiveWorkspaces.length > 0 && (
                      <span className="gs-count-badge">{effectiveWorkspaces.length} selected</span>
                    )}
                  </h3>
                  <span className="muted small-label">Stack any combination that fits this repo</span>
                </div>
                <div className="gs-ws-grid" role="group" aria-label="Stackable development workspaces">
                  {WORKSPACES.map((ws) => {
                    const selected = effectiveWorkspaces.includes(ws.id);
                    const detectedReason = detectedById.get(ws.id);
                    return (
                      <button
                        key={ws.id}
                        type="button"
                        className={`gs-ws-chip${selected ? ' is-selected' : ''}`}
                        aria-pressed={selected}
                        disabled={busy}
                        title={detectedReason ? `${ws.about} Detected: ${detectedReason}` : ws.about}
                        onClick={() => toggleWorkspace(ws.id)}
                        data-testid={`gs-ws-${ws.id}`}
                      >
                        <span>{ws.title}</span>
                        {detectedReason && <span className="gs-ws-detected-dot">Detected</span>}
                      </button>
                    );
                  })}
                </div>
                {((preview?.detected && preview.detected.length > 0) ||
                  wsCapabilities.checks.length > 0 ||
                  wsCapabilities.tools.length > 0) && (
                  <div className="gs-ws-details" data-testid="gs-ws-details">
                    {preview?.detected && preview.detected.length > 0 && (
                      <div className="gs-ws-detail-row" data-testid="gs-ws-detected">
                        <strong>Detected:</strong>
                        <span>
                          {preview.detected
                            .map((d) => `${WORKSPACES.find((w) => w.id === d.id)?.title ?? d.id} (${d.reason})`)
                            .join(' · ')}
                        </span>
                      </div>
                    )}
                    {wsCapabilities.checks.length > 0 && (
                      <div className="gs-ws-detail-row" data-testid="gs-ws-checks">
                        <strong>Verification checks:</strong>
                        <span>{wsCapabilities.checks.join(' · ')}</span>
                      </div>
                    )}
                    {wsCapabilities.tools.length > 0 && (
                      <div className="gs-ws-detail-row" data-testid="gs-ws-tools">
                        <strong>Recommended tools:</strong>
                        <span>{wsCapabilities.tools.join(' · ')}</span>
                      </div>
                    )}
                  </div>
                )}
              </section>

              <div className="gs-section">
                <div className="gs-section-head">
                  <h3>Workflow mode</h3>
                </div>
                <div className="gs-modes" role="radiogroup" aria-label="Workspace mode">
                  {STUDIO_MODES.map((m) => {
                    const info = STUDIO_MODE_INFO[m];
                    const selected = mode === m;
                    return (
                      <label key={m} className={`gs-mode-card${selected ? ' is-selected' : ''}`}>
                        <input
                          type="radio"
                          name="gs-mode"
                          checked={selected}
                          disabled={busy}
                          onChange={() => setMode(m)}
                          data-testid={`gs-mode-${m}`}
                        />
                        <span className="gs-mode-copy">
                          <strong>{info.name}</strong>
                          <small>{info.about}</small>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {loading && !preview && (
                <p className="muted" role="status" data-testid="gs-loading">
                  Scanning project for preview...
                </p>
              )}

              {preview && (
                <>
                  {retainedCustomizations.length > 0 && (
                    <section
                      className="gs-retained-box"
                      aria-label="Retained customizations"
                      data-testid="gs-retained-customizations"
                    >
                      <div className="gs-retained-head">
                        <strong>Retained customizations and existing work</strong>
                        <span className="gs-count-badge">{retainedCustomizations.length}</span>
                      </div>
                      <ul className="gs-retained-list" data-testid="gs-preserves">
                        {retainedCustomizations.map((item) => (
                          <li key={item.id} data-testid={`gs-retained-${item.category}`}>
                            <strong>{item.label}</strong>
                            <span>{item.detail}</span>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}

                  {preview.warnings.length > 0 && (
                    <div className="gs-warning-box" role="note" data-testid="gs-warnings">
                      {preview.warnings.map((w, i) => (
                        // eslint-disable-next-line react/no-array-index-key
                        <span key={i}>{w}</span>
                      ))}
                    </div>
                  )}

                  <section className="gs-section" aria-label="Selective changes">
                    <div className="gs-section-head">
                      <h3>
                        Preview changes{' '}
                        <span className="gs-count-badge">
                          {selectedCount} of {selectableChanges.length}
                        </span>
                      </h3>
                      <div className="row-actions">
                        <button
                          type="button"
                          className="ghost small"
                          disabled={busy || selectableChanges.length === 0}
                          onClick={() =>
                            setSelectedIds((cur) =>
                              applyBulkSelection(preview.changes, cur, touchedTicks.current, 'select_all'),
                            )
                          }
                          data-testid="gs-select-all"
                        >
                          Select all
                        </button>
                        <button
                          type="button"
                          className="ghost small"
                          disabled={busy || selectedCount === 0}
                          onClick={() => {
                            const hadCreate = Object.keys(activeCreateSeats).length > 0;
                            setSelectedIds((cur) =>
                              applyBulkSelection(preview.changes, cur, touchedTicks.current, 'clear'),
                            );
                            // If any create specialist was active, refresh preview without it so dependent packs drop.
                            if (hadCreate) {
                              schedulePreview(
                                mode,
                                assignmentsEdited.current ? assignments : undefined,
                                {},
                                true,
                                explicitWorkspaces,
                              );
                            }
                          }}
                          data-testid="gs-select-none"
                        >
                          Clear
                        </button>
                      </div>
                    </div>

                    {previewBuckets.length === 0 && unsupportedChanges.length === 0 ? (
                      <p className="muted">This project is already up to date for {STUDIO_MODE_INFO[mode].name}.</p>
                    ) : (
                      <div className="gs-buckets" data-testid="gs-items-list">
                        {previewBuckets.map((bucket) => {
                          const bucketSelected = bucket.items.filter((i) => selectedIds.has(i.id)).length;
                          const allBucketSelected = bucketSelected === bucket.items.length;
                          return (
                            <div
                              key={bucket.id}
                              className="gs-bucket"
                              data-testid={`gs-bucket-${bucket.id}`}
                              role="group"
                              aria-label={bucket.title}
                            >
                              <div className="gs-bucket-head">
                                <div className="gs-bucket-copy">
                                  <strong>
                                    {bucket.title}{' '}
                                    <span className="gs-count-badge">
                                      {bucketSelected} / {bucket.items.length}
                                    </span>
                                  </strong>
                                  <small>{bucket.subtitle}</small>
                                </div>
                                <button
                                  type="button"
                                  className="ghost small"
                                  disabled={busy}
                                  onClick={() =>
                                    setSelectedIds((cur) =>
                                      applyBulkSelection(
                                        preview.changes,
                                        cur,
                                        touchedTicks.current,
                                        allBucketSelected ? 'clear_ids' : 'select_ids',
                                        bucket.items.map((i) => i.id),
                                      ),
                                    )
                                  }
                                  data-testid={`gs-bucket-toggle-${bucket.id}`}
                                >
                                  {allBucketSelected ? 'Skip section' : 'Select section'}
                                </button>
                              </div>
                              <ul className="gs-list">
                                {bucket.items.map((item) => {
                                  const check = canSelectChange(item, activeCreateSeats);
                                  const checked = check.ok && selectedIds.has(item.id);
                                  const layer = knowledgeLayerLabel(item.id);
                                  const pack = item.id.startsWith('knowledge:')
                                    ? packById.get(item.id.slice('knowledge:'.length))
                                    : undefined;
                                  return (
                                    <li key={item.id}>
                                      <label className={`gs-item-row${check.ok ? '' : ' is-unsupported'}`}>
                                        <input
                                          type="checkbox"
                                          checked={checked}
                                          disabled={busy || !check.ok}
                                          onChange={() => toggleChange(item.id)}
                                          data-testid={`gs-item-${item.id}`}
                                        />
                                        <span className="gs-item-main">
                                          <span className="gs-item-top">
                                            <strong>{item.label}</strong>
                                            <span
                                              className={`gs-badge ${
                                                bucket.id === 'knowledge'
                                                  ? 'is-knowledge'
                                                  : bucket.id === 'roles'
                                                    ? 'is-role'
                                                    : 'is-skipped'
                                              }`}
                                            >
                                              {layer ?? CHANGE_KIND_LABELS[item.kind] ?? item.kind}
                                            </span>
                                          </span>
                                          <span className="gs-item-summary">
                                            {item.from && pack?.news ? `What changed: ${pack.news}` : item.detail}
                                          </span>
                                          {(item.from || item.to) && (
                                            <span className="gs-item-summary">
                                              {item.from ? `${item.from} -> ` : ''}
                                              {item.to ?? ''}
                                            </span>
                                          )}
                                          {item.files.length > 0 && (
                                            <span className="gs-item-summary">New files: {item.files.join(', ')}</span>
                                          )}
                                        </span>
                                      </label>
                                    </li>
                                  );
                                })}
                              </ul>
                            </div>
                          );
                        })}

                        {unsupportedChanges.length > 0 && (
                          <div className="gs-bucket" data-testid="gs-bucket-unsupported">
                            <div className="gs-bucket-head">
                              <div className="gs-bucket-copy">
                                <strong>
                                  Not supported on this project yet{' '}
                                  <span className="gs-count-badge">{unsupportedChanges.length}</span>
                                </strong>
                                <small>Shown for transparency and never selected or applied.</small>
                              </div>
                            </div>
                            <ul className="gs-list">
                              {unsupportedChanges.map((item) => (
                                <li key={item.id}>
                                  <label className="gs-item-row is-unsupported">
                                    <input
                                      type="checkbox"
                                      checked={false}
                                      disabled
                                      readOnly
                                      data-testid={`gs-item-${item.id}`}
                                    />
                                    <span className="gs-item-main">
                                      <span className="gs-item-top">
                                        <strong>{item.label}</strong>
                                        <span className="gs-badge is-unsupported">Not supported</span>
                                      </span>
                                      <span className="gs-item-summary">{item.detail}</span>
                                      {item.reason && <span className="gs-item-reason">{item.reason}</span>}
                                    </span>
                                  </label>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    )}
                  </section>

                  {preview.chats.length > 0 && (
                    <section className="gs-section" aria-label="Map existing chats">
                      <div className="gs-section-head">
                        <button
                          type="button"
                          className="gs-section-toggle"
                          aria-expanded={showChats}
                          onClick={() => setShowChats((v) => !v)}
                          data-testid="gs-toggle-chats"
                        >
                          <Icon name={showChats ? 'chevronDown' : 'chevronRight'} size={14} />
                          <span>Map existing chats</span>
                          <span className="gs-count-badge">{preview.chats.length}</span>
                        </button>
                        {showChats && (
                          <div className="row-actions">
                            <button
                              type="button"
                              className="ghost small"
                              disabled={busy}
                              onClick={applyRecommendations}
                              data-testid="gs-use-recommendations"
                            >
                              Use recommendations
                            </button>
                            <button
                              type="button"
                              className="ghost small"
                              disabled={busy}
                              onClick={clearAssignments}
                              data-testid="gs-clear-assignments"
                            >
                              Leave general
                            </button>
                          </div>
                        )}
                      </div>
                      {showChats && (
                        <ul className="gs-list" data-testid="gs-chat-map-list">
                          {preview.chats.map((c) => {
                            const picked = assignments[c.chatId] ?? '';
                            const chatRoles = rolesForWorkspaces(effectiveWorkspaces, [
                              c.roleId,
                              assignments[c.chatId],
                              c.suggestion?.roleId,
                            ]);
                            return (
                              <li key={c.chatId} className="gs-map-row">
                                <div className="gs-map-info">
                                  <div className="gs-map-title">
                                    <ModelIcon provider={c.provider} size={14} />
                                    <span>{rec.name(c.title)}</span>
                                    {c.working && <span className="gs-badge is-applied">Active</span>}
                                    {c.ownRole && (
                                      <span
                                        className="gs-badge is-skipped"
                                        title="Your own role words stay as they are; this only adds the specialist job beside it."
                                      >
                                        Custom: {c.ownRole} (kept)
                                      </span>
                                    )}
                                  </div>
                                  <span className="gs-map-reason">
                                    {c.ownRole
                                      ? `Your custom role words stay untouched.${c.suggestion ? ` Suggestion: ${c.suggestion.reason} (${c.suggestion.sure} match).` : ''}`
                                      : c.suggestion
                                        ? `${c.suggestion.reason} (${c.suggestion.sure} match${c.suggestion.sure === 'low' ? ', left unticked' : ''})`
                                        : `${c.messages} ${c.messages === 1 ? 'message' : 'messages'}`}
                                  </span>
                                </div>
                                <Select
                                  aria-label={`Specialist role for ${rec.name(c.title)}`}
                                  value={picked}
                                  disabled={busy}
                                  onChange={(e) =>
                                    changeChatRole(c.chatId, (e.target.value || null) as StudioRoleId | null)
                                  }
                                  data-testid={`gs-chat-role-${c.chatId}`}
                                >
                                  <option value="">Keep as general chat</option>
                                  {chatRoles.map((r) => (
                                    <option key={r.id} value={r.id}>
                                      {r.name}
                                    </option>
                                  ))}
                                </Select>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </section>
                  )}

                  {createChanges.length > 0 && (
                    <section className="gs-section" aria-label="Optional missing specialists">
                      <div className="gs-section-head">
                        <button
                          type="button"
                          className="gs-section-toggle"
                          aria-expanded={showSpecialists}
                          onClick={() => setShowSpecialists((v) => !v)}
                          data-testid="gs-toggle-specialists"
                        >
                          <Icon name={showSpecialists ? 'chevronDown' : 'chevronRight'} size={14} />
                          <span>Optional missing specialists</span>
                          <span className="gs-count-badge">
                            {createChanges.filter((c) => selectedIds.has(c.id)).length} / {createChanges.length}
                          </span>
                        </button>
                      </div>
                      {showSpecialists && (
                        <ul className="gs-list" data-testid="gs-missing-specialists">
                          {createChanges.map((ch) => {
                            const role = ch.roleId ? studioRole(ch.roleId) : null;
                            const roleId = ch.roleId;
                            const seatKey = roleId ? (createSeatKeys[roleId] ?? defaultChoice?.key ?? '') : '';
                            const checked = selectedIds.has(ch.id) && Boolean(roleId && createSeats[roleId]);
                            const canPick = ch.supported && joinableChoices.length > 0;
                            return (
                              <li key={ch.id} className="gs-map-row">
                                <label className={`gs-item-row${canPick ? '' : ' is-unsupported'}`}>
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    disabled={busy || !canPick || !roleId}
                                    onChange={(e) => roleId && toggleCreateSpecialist(ch.id, roleId, e.target.checked)}
                                    data-testid={`gs-create-specialist-${roleId ?? ch.id}`}
                                  />
                                  <span className="gs-item-main">
                                    <strong>{role?.name ?? ch.label}</strong>
                                    <span className="gs-item-summary">{role?.about ?? ch.detail}</span>
                                    {!ch.supported && ch.reason && <span className="gs-item-reason">{ch.reason}</span>}
                                  </span>
                                </label>
                                {roleId && (
                                  <Select
                                    aria-label={`AI for ${role?.name ?? roleId}`}
                                    value={seatKey}
                                    disabled={busy || !canPick}
                                    onChange={(e) => pickSpecialistSeat(ch.id, roleId, e.target.value)}
                                    data-testid={`gs-create-seat-${roleId}`}
                                  >
                                    {joinableChoices.length === 0 && <option value="">No AI connected</option>}
                                    {joinableChoices.map((c) => (
                                      <option key={c.key} value={c.key}>
                                        {c.label}
                                        {connected[c.key] === false ? ' (not connected)' : ''}
                                      </option>
                                    ))}
                                  </Select>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </section>
                  )}
                </>
              )}

              <WorkspaceChecks key={project.id} projectId={project.id} disabled={busy} />
              {runs.length > 0 && (
                <section className="gs-section" aria-label="Rollback history">
                  <div className="gs-section-head">
                    <button
                      type="button"
                      className="gs-section-toggle"
                      aria-expanded={showHistory}
                      onClick={() => setShowHistory((v) => !v)}
                      data-testid="gs-toggle-rollback"
                    >
                      <Icon name={showHistory ? 'chevronDown' : 'chevronRight'} size={14} />
                      <span>Previous studio runs (rollback)</span>
                      <span className="gs-count-badge">{runs.length}</span>
                    </button>
                  </div>
                  {showHistory && (
                    <ul className="gs-list" data-testid="gs-rollback-list">
                      {runs.map((run) => (
                        <li key={run.id} className="gs-snap-row">
                          <div className="gs-snap-meta">
                            <strong>
                              {run.kind === 'upgrade' ? 'Upgrade' : 'Setup'} ({STUDIO_MODE_INFO[run.mode].name})
                            </strong>
                            <small>
                              {formatWhen(new Date(run.at).toISOString())} · {runStateLabel(run.state)} ·{' '}
                              {run.outcomes.length} {run.outcomes.length === 1 ? 'item' : 'items'}
                            </small>
                          </div>
                          <button
                            type="button"
                            className="secondary small"
                            disabled={busy || !run.canRollBack}
                            onClick={() => void handlePreviewRollback(run)}
                            data-testid={`gs-rollback-${run.id}`}
                          >
                            {run.state === 'undone' ? 'Undone' : 'Roll back'}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )}
            </>
          )}
        </div>

        {error && (
          <p className="create-job-error" role="alert" data-testid="gs-error">
            {error}
          </p>
        )}

        <footer className="modal-foot">
          <div className="gs-foot-left">
            {missingWorkspace && !applied && (
              <span role="status">Select the workspace change to apply this setup.</span>
            )}
            {!applied && (
              <button
                type="button"
                className="ghost small"
                disabled={loading || busy}
                onClick={() =>
                  void loadPreviewNow(
                    mode,
                    assignmentsEdited.current ? assignments : undefined,
                    activeCreateSeats,
                    true,
                    explicitWorkspaces,
                  )
                }
                data-testid="gs-refresh-preview"
              >
                <Icon name="refresh" size={13} />
                Refresh preview
              </button>
            )}
            {!applied && preview?.status.state === 'upgrade' && (
              <button
                type="button"
                className="ghost small"
                disabled={busy}
                onClick={() => void handleLater()}
                data-testid="gs-upgrade-later"
              >
                Remind later
              </button>
            )}
          </div>
          {applied ? (
            <button type="button" className="primary" onClick={onClose} data-testid="gs-done">
              Done
            </button>
          ) : (
            <>
              <button type="button" className="secondary" onClick={tryClose}>
                Cancel
              </button>
              <button
                type="button"
                className="primary"
                disabled={missingWorkspace || loading || busy || !previewMatchesInputs || selectedCount === 0}
                onClick={() => void handleApply()}
                data-testid="gs-apply"
              >
                {busy
                  ? 'Applying...'
                  : preview?.kind === 'upgrade'
                    ? `Apply ${selectedCount} selected`
                    : `Apply setup (${selectedCount})`}
              </button>
            </>
          )}
        </footer>
      </div>
    </dialog>
  );
}
