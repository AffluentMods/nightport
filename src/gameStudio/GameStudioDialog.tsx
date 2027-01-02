// Guided 3-step dialog for workspace setup, project conversion, selective upgrades, and rollback.
// Consumes the GameStudioClient interface so unit tests run with mocked data and runtime binds to IPC cleanly.
import { WorkspaceChecks } from './WorkspaceChecks';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { TrioAccount } from '../../electron/chat/trio';
import { BulkChats } from '../components/BulkChats';
import { isRemote } from '../remote/bridge';
import type { Chat } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import type { ModelOption, EffortLevel } from '../../electron/shared/types';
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
  SETUP_STEPS,
  applyBulkSelection,
  buildApplyPayload,
  canSelectChange,
  collectRetainedCustomizations,
  engineLabel,
  formatStudioVersion,
  initialChatAssignments,
  initialSetupStep,
  knowledgeLayerLabel,
  knowledgeWords,
  normalizeWorkspaces,
  partitionChanges,
  partitionPreviewBuckets,
  previewInputsKey,
  reconcileSelectionOnPreview,
  rolesForWorkspaces,
  runStateLabel,
  scanWords,
  selectedCreateSeats,
  summarizeApplied,
  summarizeReviewBuckets,
  summarizeRollback,
  stepSubtitles,
  summarizeWorkspaceCapabilities,
  toggleWorkspaceSelection,
  workspaceTitles,
  type SetupStepId,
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
  /** The steps of Help I came with: in here, as nothing outside an open dialog can be used. */
  guide?: ReactNode;
}

/** What waits in the lead's box: the report itself goes along with it (electron/games/studio.ts, tellChanged). */
export const ASK_LEAD_WORDS =
  'The setup of this project just changed. Go through all of it: compare it with the plan, the saved decisions, ' +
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
  guide,
}: GameStudioDialogProps) {
  const rec = useRedactor();
  const [editing, setEditing] = useState<Chat | null>(null);
  const [opening, setOpening] = useState<number | null>(null);
  async function editChat(id: number) {
    setOpening(id);
    try {
      const chats = await unwrap(api.chats.list({ projectId: project.id }));
      const chat = chats.find((c) => c.id === id);
      if (!chat) throw Error('This chat is no longer in the project.');
      setEditing(chat);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to open chat');
    } finally {
      setOpening(null);
    }
  }
  const { choices, connected } = useModelChoices(claudeAccounts);
  const joinableChoices = useMemo(() => choices.filter((c) => canJoin(c.provider)), [choices]);
  const defaultChoice = useMemo(
    () => joinableChoices.find((c) => connected[c.key] !== false) ?? joinableChoices[0] ?? null,
    [joinableChoices, connected],
  );

  const dialogRef = useRef<HTMLDialogElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState<SetupStepId>(() => initialSetupStep(initialStatus, requestedProfiles));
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

  // On-demand disclosures keep each step calm and uncluttered until the user asks for detail.
  const [showCapabilities, setShowCapabilities] = useState(false);
  const [showSpecialists, setShowSpecialists] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [showRetained, setShowRetained] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

  const [applied, setApplied] = useState<StudioApplied | null>(null);
  const [rollbackPreview, setRollbackPreview] = useState<{ run: StudioRun; dry: StudioRollback } | null>(null);
  const [rolledBack, setRolledBack] = useState<StudioRollback | null>(null);

  const assignmentsEdited = useRef(false);
  const workspacesEdited = useRef(Boolean(requestedProfiles?.length));
  const stepTouched = useRef(false);
  /** User-toggled ticks by change id, preserved across debounced preview refreshes and bulk actions. */
  const touchedTicks = useRef<Map<string, boolean>>(new Map());

  const { tryClose, dialogProps } = useSafeClose(dialogRef, {
    losing: null,
    busy,
    close: onClose,
  });

  useLayoutEffect(() => {
    const d = dialogRef.current;
    if (d && !d.open) d.showModal();
    return () => {
      if (d?.open) d.close();
    };
  }, []);

  type Picks = Record<string, Pick<StudioSeat, 'model' | 'effort'>>;
  const [picks, setPicks] = useState<Picks>({});
  const [catalog, setCatalog] = useState<Record<string, ModelOption[]>>({});
  const pending = useRef(new Set<string>());
  const loadModels = useCallback((provider: StudioSeat['provider']) => {
    if (pending.current.has(provider)) return;
    pending.current.add(provider);
    void unwrap(api.providers.models({ provider }))
      .catch(() => [])
      .then((list) => {
        pending.current.delete(provider);
        setCatalog((old) => ({ ...old, [provider]: list }));
      });
  }, []);
  const createSeats = useMemo<Record<string, StudioSeat>>(() => {
    const map: Record<string, StudioSeat> = {};
    for (const [roleId, choiceKey] of Object.entries(createSeatKeys)) {
      const choice = joinableChoices.find((c) => c.key === choiceKey);
      if (choice) map[roleId] = { ...seatFromSpec(choice.spec), ...picks[roleId] };
    }
    return map;
  }, [createSeatKeys, joinableChoices, picks]);
  useEffect(() => {
    for (const seat of Object.values(createSeats)) if (!catalog[seat.provider]) loadModels(seat.provider);
  }, [createSeats, catalog, loadModels]);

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
            if (next.chats.length === 0) {
              setShowSpecialists(true);
            }
          }
          if (!stepTouched.current && !requestedProfiles?.length && next.kind === 'upgrade') {
            setStep('review');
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

  // A preview can drop a proposed specialist when an existing chat fills its job.
  // Recheck the remaining choices before enabling Apply, just as Refresh would.
  const retriedInputs = useRef<string | null>(null);
  useEffect(() => {
    if (previewMatchesInputs || !preview) {
      retriedInputs.current = null;
      return;
    }
    if (loading || busy || applied || rolledBack || coordinatorRef.current?.isPending()) return;
    if (retriedInputs.current === currentInputsKey) return;
    retriedInputs.current = currentInputsKey;
    void loadPreviewNow(
      mode,
      assignmentsEdited.current ? assignments : undefined,
      activeCreateSeats,
      true,
      explicitWorkspaces,
    );
  }, [
    previewMatchesInputs,
    preview,
    loading,
    busy,
    applied,
    rolledBack,
    currentInputsKey,
    loadPreviewNow,
    mode,
    assignments,
    activeCreateSeats,
    explicitWorkspaces,
  ]);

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
  const bucketSummaries = useMemo(
    () => summarizeReviewBuckets(previewBuckets, selectedIds),
    [previewBuckets, selectedIds],
  );
  const retainedCustomizations = useMemo(
    () => (preview ? collectRetainedCustomizations(preview, (s) => rec.name(s)) : []),
    [preview, rec],
  );
  const packById = useMemo(() => new Map((preview?.status.packs ?? []).map((p) => [p.id, p])), [preview]);
  const createChanges = useMemo(() => (preview?.changes ?? []).filter((c) => c.kind === 'create'), [preview]);
  const selectedCreateChanges = useMemo(
    () => createChanges.filter((c) => selectedIds.has(c.id) && Boolean(c.roleId && activeCreateSeats[c.roleId])),
    [createChanges, selectedIds, activeCreateSeats],
  );

  const mappedChatCount = useMemo(() => {
    if (!preview) return 0;
    return preview.chats.filter((c) => Boolean(assignments[c.chatId])).length;
  }, [preview, assignments]);

  const subtitles = useMemo(
    () =>
      stepSubtitles({
        workspaces: effectiveWorkspaces,
        mode,
        chatCount: preview?.chats.length ?? 0,
        mappedCount: mappedChatCount,
        createCount: selectedCreateChanges.length,
        selectedCount,
        loading,
        hasPreview: Boolean(preview),
      }),
    [effectiveWorkspaces, mode, preview, mappedChatCount, selectedCreateChanges.length, selectedCount, loading],
  );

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
    stepTouched.current = true;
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
    for (const roleId of Object.keys(nextSeats)) {
      if (!allowed.has(roleId as StudioRoleId)) {
        delete nextSeats[roleId];
        touchedTicks.current.set('create:' + roleId, false);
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

  const seatsFromKeys = (keys: Record<string, string>, options = picks): Record<string, StudioSeat> => {
    const map: Record<string, StudioSeat> = {};
    for (const [roleId, choiceKey] of Object.entries(keys)) {
      const choice = joinableChoices.find((c) => c.key === choiceKey);
      if (choice) map[roleId] = { ...seatFromSpec(choice.spec), ...options[roleId] };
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

  const pickSpecialistSeat = (changeId: string, roleId: StudioRoleId, choiceKey: string, pick: Picks[string] = {}) => {
    const options = { ...picks, [roleId]: pick };
    setPicks(options);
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
      const nextActiveSeats = selectedCreateSeats(
        preview?.changes ?? [],
        nextSelected,
        seatsFromKeys(nextKeys, options),
      );
      schedulePreview(
        mode,
        assignmentsEdited.current ? assignments : undefined,
        nextActiveSeats,
        true,
        explicitWorkspaces,
      );
    }
  };

  const missingWorkspace = Boolean(
    preview?.changes.some((c) => c.id === 'workspaces') && !selectedIds.has('workspaces'),
  );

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
      title: 'Take back this setup?',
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
      setPicks({});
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

  const goStep = (next: SetupStepId) => {
    stepTouched.current = true;
    setStep(next);
    bodyRef.current?.scrollTo({ top: 0 });
  };

  // Scroll to top when showing outcomes or rollback results.
  useEffect(() => {
    if (applied || rolledBack || rollbackPreview) bodyRef.current?.scrollTo({ top: 0 });
  }, [applied, rolledBack, rollbackPreview]);

  const appliedSummary = applied ? summarizeApplied(applied) : null;
  const rollbackSummary = rolledBack ? summarizeRollback(rolledBack.outcomes) : null;
  const packWords = applied ? '' : knowledgeWords(preview);
  const activeWsTitles = workspaceTitles(effectiveWorkspaces);
  const isUpgrade = (preview?.kind ?? (initialStatus?.state === 'upgrade' ? 'upgrade' : 'setup')) === 'upgrade';

  const title = isUpgrade
    ? `Update the setup: ${rec.name(project.name)}`
    : preview?.kind === 'current'
      ? `The setup of this project: ${rec.name(project.name)}`
      : `Set up this project: ${rec.name(project.name)}`;

  const stepIndex = SETUP_STEPS.findIndex((s) => s.id === step);
  const showingOutcome = Boolean(applied && appliedSummary);

  const nextAction = () => {
    if (step === 'workspace') goStep('team');
    else if (step === 'team') goStep('review');
  };

  const prevAction = () => {
    if (step === 'review') goStep('team');
    else if (step === 'team') goStep('workspace');
  };

  return (
    <dialog
      ref={dialogRef}
      className="modal-dialog gs-dialog"
      aria-labelledby="gs-title"
      {...dialogProps}
      data-testid="game-studio-dialog"
    >
      {guide}
      <div className="modal-card gs-card">
        <header className="modal-head gs-head">
          <div className="gs-head-main">
            <div className="gs-head-title-row">
              <h2 id="gs-title">{title}</h2>
              {projects && projects.length > 1 && onSwitchProject && (
                <div className="gs-project-picker">
                  <label htmlFor="gs-project-select" className="sr-only">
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
            <p className="gs-head-sub" data-testid="gs-meta-strip">
              {preview ? (
                <>
                  <span data-testid="gs-studio-version">
                    {formatStudioVersion(preview.status.version, preview.status.latestVersion)}
                  </span>
                  {preview.status.engine && <span> · {engineLabel(preview.status)}</span>}
                  <span>
                    {' · '}
                    {preview.chatCount} existing {preview.chatCount === 1 ? 'chat' : 'chats'}
                  </span>
                  {packWords && (
                    <span className="gs-head-accent" data-testid="gs-pack-updates">
                      {' · '}
                      {packWords}
                    </span>
                  )}
                </>
              ) : (
                <span>Previewing project changes safely before anything is written.</span>
              )}
            </p>
          </div>
          <button type="button" className="ghost icon-only" aria-label="Close" onClick={tryClose}>
            <Icon name="x" size={16} />
          </button>
        </header>

        {!showingOutcome && (
          <nav className="gs-stepper" aria-label="Steps of the setup" data-testid="gs-stepper">
            {SETUP_STEPS.map((s, idx) => {
              const active = s.id === step;
              const completed = idx < stepIndex;
              return (
                <button
                  key={s.id}
                  type="button"
                  className={`gs-step-tab${active ? ' is-active' : ''}${completed ? ' is-done' : ''}`}
                  aria-current={active ? 'step' : undefined}
                  disabled={busy}
                  onClick={() => goStep(s.id)}
                  data-testid={`gs-step-tab-${s.id}`}
                >
                  <span className="gs-step-num" aria-hidden="true">
                    {completed ? <Icon name="check" size={12} /> : s.num}
                  </span>
                  <span className="gs-step-copy">
                    <span className="gs-step-title">{s.title}</span>
                    <span className="gs-step-sub">{subtitles[s.id]}</span>
                  </span>
                </button>
              );
            })}
          </nav>
        )}

        <div className="gs-body" ref={bodyRef}>
          {rolledBack && rollbackSummary && (
            <section className="gs-panel" aria-label="Rollback result" data-testid="gs-rollback-result">
              <div className={`gs-result-banner ${rollbackSummary.failed > 0 ? 'is-bad' : 'is-ok'}`} role="status">
                <div>
                  <strong>{rollbackSummary.headline}</strong>
                  <p>Later chats, messages, and edited files were kept untouched.</p>
                </div>
              </div>
              <ul className="gs-list">
                {rolledBack.outcomes.map((o) => (
                  <li key={o.id} className="gs-outcome-row">
                    <div className="gs-item-top">
                      <strong>{o.label}</strong>
                      <span className={`gs-status-tag is-${o.result === 'done' ? 'applied' : o.result}`}>
                        {o.result === 'done' ? 'Restored' : o.result === 'skipped' ? 'Kept (changed since)' : 'Failed'}
                      </span>
                    </div>
                    {o.note && <div className="gs-item-summary">{o.note}</div>}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {rollbackPreview && (
            <section className="gs-panel" aria-label="Rollback preview" data-testid="gs-rollback-preview">
              <div className="gs-result-banner is-warn">
                <div>
                  <strong>Preview rollback ({formatWhen(new Date(rollbackPreview.run.at).toISOString())})</strong>
                  <p>Nothing has been undone yet. Items that changed later stay untouched.</p>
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
                  <li key={o.id} className="gs-outcome-row">
                    <div className="gs-item-top">
                      <strong>{o.label}</strong>
                      <span className={`gs-status-tag is-${o.result === 'done' ? 'applied' : o.result}`}>
                        {o.result === 'done'
                          ? 'Will restore'
                          : o.result === 'skipped'
                            ? 'Kept (changed since)'
                            : 'Failed'}
                      </span>
                    </div>
                    {o.note && <div className="gs-item-summary">{o.note}</div>}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {showingOutcome && applied && appliedSummary ? (
            <section className="gs-panel" aria-label="Update results" data-testid="gs-apply-result">
              <div
                className={`gs-result-banner ${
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
                    <p>
                      Created {applied.made.length} new specialist {applied.made.length === 1 ? 'chat' : 'chats'}.
                    </p>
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
                <div className="gs-lead-card" data-testid="gs-lead">
                  <div className="gs-lead-copy">
                    <strong>{rec.name(applied.lead.title)}</strong>
                    <p>Leads this project and gets a full report of these changes with your next message.</p>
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
                  <li key={o.id} className="gs-outcome-row" data-testid={`gs-outcome-${o.id}`}>
                    <div className="gs-item-top">
                      <strong>{o.label}</strong>
                      <span className={`gs-status-tag is-${o.result === 'done' ? 'applied' : o.result}`}>
                        {o.result === 'done' ? 'Done' : o.result === 'skipped' ? 'Skipped' : 'Failed'}
                      </span>
                    </div>
                    {o.note && <div className="gs-item-summary">{o.note}</div>}
                  </li>
                ))}
              </ul>
            </section>
          ) : step === 'workspace' ? (
            <div className="gs-step-pane" data-testid="gs-step-workspace">
              <section className="gs-section" aria-label="What are you building?" data-testid="gs-workspaces-section">
                <div className="gs-section-head">
                  <div>
                    <h3>What are you building?</h3>
                    <p className="gs-section-sub" role="status" data-testid="gs-scan-status">
                      {scanWords(loading && !preview, preview ? detectedById.size : null)}
                    </p>
                  </div>
                </div>

                <div className="gs-ws-grid" role="group" aria-label="Kinds of project, more than one if you like">
                  {WORKSPACES.map((ws) => {
                    const selected = effectiveWorkspaces.includes(ws.id);
                    const detectedReason = detectedById.get(ws.id);
                    return (
                      <button
                        key={ws.id}
                        type="button"
                        className={`gs-ws-tile${selected ? ' is-selected' : ''}`}
                        aria-pressed={selected}
                        disabled={busy}
                        title={detectedReason ? `${ws.about} Detected: ${detectedReason}` : ws.about}
                        onClick={() => toggleWorkspace(ws.id)}
                        data-testid={`gs-ws-${ws.id}`}
                      >
                        <span className="gs-ws-check" aria-hidden="true">
                          {selected && <Icon name="check" size={12} />}
                        </span>
                        <span className="gs-ws-label">
                          {ws.title}
                          {detectedReason && <span className="gs-ws-detected-mark">Detected</span>}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {(wsCapabilities.checks.length > 0 || wsCapabilities.tools.length > 0) && (
                  <div className="gs-disclosure" data-testid="gs-ws-details">
                    <button
                      type="button"
                      className="gs-disclosure-btn"
                      aria-expanded={showCapabilities}
                      onClick={() => setShowCapabilities((v) => !v)}
                      data-testid="gs-toggle-capabilities"
                    >
                      <Icon name={showCapabilities ? 'chevronDown' : 'chevronRight'} size={14} />
                      <span>Included checks and tools</span>
                      <span className="gs-disclosure-meta">
                        {wsCapabilities.checks.length} {wsCapabilities.checks.length === 1 ? 'check' : 'checks'},{' '}
                        {wsCapabilities.tools.length} {wsCapabilities.tools.length === 1 ? 'tool' : 'tools'}
                      </span>
                    </button>
                    {showCapabilities && (
                      <div className="gs-disclosure-body">
                        {wsCapabilities.checks.length > 0 && (
                          <div className="gs-ws-detail-row" data-testid="gs-ws-checks">
                            <strong>Verification checks:</strong>
                            <span>{wsCapabilities.checks.join(', ')}</span>
                          </div>
                        )}
                        {wsCapabilities.tools.length > 0 && (
                          <div className="gs-ws-detail-row" data-testid="gs-ws-tools">
                            <strong>Recommended tools:</strong>
                            <span>{wsCapabilities.tools.join(', ')}</span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </section>

              <section className="gs-section" aria-label="How many work on it">
                <div className="gs-section-head">
                  <div>
                    <h3>How many work on it</h3>
                    <p className="gs-section-sub">Start with one chat or share the work across a team.</p>
                  </div>
                </div>
                <div className="gs-mode-list" role="radiogroup" aria-label="How many work on it">
                  {STUDIO_MODES.map((m) => {
                    const info = STUDIO_MODE_INFO[m];
                    const selected = mode === m;
                    const roleCount = info.roles.length;
                    return (
                      <label key={m} className={`gs-mode-row${selected ? ' is-selected' : ''}`}>
                        <input
                          type="radio"
                          name="gs-mode"
                          checked={selected}
                          disabled={busy}
                          onChange={() => {
                            stepTouched.current = true;
                            setMode(m);
                          }}
                          data-testid={`gs-mode-${m}`}
                        />
                        <span className="gs-mode-copy">
                          <strong>{info.name}</strong>
                          <small>{info.about}</small>
                        </span>
                        <span className="gs-mode-meta">
                          {roleCount} {roleCount === 1 ? 'role' : 'roles'}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </section>
            </div>
          ) : step === 'team' ? (
            <div className="gs-step-pane" data-testid="gs-step-team">
              {loading && !preview ? (
                <p className="gs-empty-note" role="status" data-testid="gs-loading">
                  Scanning project chats and suggested roles...
                </p>
              ) : preview ? (
                <>
                  <section className="gs-section" aria-label="Map existing chats" data-testid="gs-chats-section">
                    <div className="gs-section-head">
                      <div>
                        <h3>Existing chats</h3>
                        <p className="gs-section-sub">
                          Match chats to specialist roles or leave them general. Custom role instructions stay
                          untouched.
                        </p>
                      </div>
                      {preview.chats.length > 0 && (
                        <div className="row-actions">
                          <button
                            type="button"
                            className="ghost small"
                            disabled={busy}
                            onClick={applyRecommendations}
                            data-testid="gs-use-recommendations"
                          >
                            Use suggestions
                          </button>
                          <button
                            type="button"
                            className="ghost small"
                            disabled={busy}
                            onClick={clearAssignments}
                            data-testid="gs-clear-assignments"
                          >
                            Keep all general
                          </button>
                        </div>
                      )}
                    </div>

                    {preview.chats.length === 0 ? (
                      <div className="gs-empty-box">
                        <p>No chats in this project yet.</p>
                        <span>You can add optional specialists below, or start chats anytime later.</span>
                      </div>
                    ) : (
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
                                  {c.working && <span className="gs-status-tag is-applied">Active</span>}
                                  {c.ownRole && (
                                    <span
                                      className="gs-status-tag is-skipped"
                                      title="Your own role words stay as they are; this only adds the specialist job beside it."
                                    >
                                      Custom: {c.ownRole}
                                    </span>
                                  )}
                                </div>
                                <span className="gs-map-reason">
                                  {c.ownRole
                                    ? `Custom role instructions kept.${c.suggestion ? ` Suggestion: ${c.suggestion.reason} (${c.suggestion.sure} match).` : ''}`
                                    : c.suggestion
                                      ? `${c.suggestion.reason} (${c.suggestion.sure} match${c.suggestion.sure === 'low' ? ', left unticked' : ''})`
                                      : `${c.messages} ${c.messages === 1 ? 'message' : 'messages'}`}
                                </span>
                              </div>
                              <div className="gs-pickers">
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
                                {!isRemote && (
                                  <button
                                    type="button"
                                    className="ghost small"
                                    disabled={busy || c.working || opening !== null}
                                    data-testid={`gs-edit-chat-${c.chatId}`}
                                    onClick={() => void editChat(c.chatId)}
                                  >
                                    {c.working
                                      ? 'Finish work to edit'
                                      : opening === c.chatId
                                        ? 'Opening?'
                                        : 'Edit AI and model'}
                                  </button>
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </section>

                  {createChanges.length > 0 && (
                    <section className="gs-section" aria-label="Optional missing specialists">
                      <div className="gs-disclosure">
                        <button
                          type="button"
                          className="gs-disclosure-btn"
                          aria-expanded={showSpecialists}
                          onClick={() => setShowSpecialists((v) => !v)}
                          data-testid="gs-toggle-specialists"
                        >
                          <Icon name={showSpecialists ? 'chevronDown' : 'chevronRight'} size={14} />
                          <span>Add specialists and choose models</span>
                          <span className="gs-disclosure-meta">
                            {selectedCreateChanges.length} of {createChanges.length} selected
                          </span>
                        </button>
                        {showSpecialists && (
                          <ul className="gs-list gs-disclosure-list" data-testid="gs-missing-specialists">
                            {createChanges.map((ch) => {
                              const role = ch.roleId ? studioRole(ch.roleId) : null;
                              const roleId = ch.roleId;
                              const seatKey = roleId ? (createSeatKeys[roleId] ?? defaultChoice?.key ?? '') : '';
                              const checked = selectedIds.has(ch.id) && Boolean(roleId && createSeats[roleId]);
                              const seat = roleId && checked ? createSeats[roleId] : undefined;
                              const models = seat ? catalog[seat.provider] : undefined;
                              const selectedModel = models?.find((m) => m.value === seat?.model);
                              const canPick = ch.supported && joinableChoices.length > 0;
                              return (
                                <li key={ch.id} className="gs-map-row">
                                  <label className={`gs-item-row${canPick ? '' : ' is-unsupported'}`}>
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      disabled={busy || !canPick || !roleId}
                                      onChange={(e) =>
                                        roleId && toggleCreateSpecialist(ch.id, roleId, e.target.checked)
                                      }
                                      data-testid={`gs-create-specialist-${roleId ?? ch.id}`}
                                    />
                                    <span className="gs-item-main">
                                      <strong>{role?.name ?? ch.label}</strong>
                                      <span className="gs-item-summary">{role?.about ?? ch.detail}</span>
                                      {!ch.supported && ch.reason && (
                                        <span className="gs-item-reason">{ch.reason}</span>
                                      )}
                                    </span>
                                  </label>
                                  {roleId && (
                                    <div className={seat ? 'gs-pickers gs-configured' : 'gs-pickers'}>
                                      {seat && <span>AI</span>}{' '}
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
                                      {seat && (
                                        <>
                                          <span>Model</span>
                                          <Select
                                            aria-label={`Model for ${role?.name ?? roleId}`}
                                            data-testid={`gs-model-${roleId}`}
                                            disabled={busy || !models?.length}
                                            value={seat.model ?? ''}
                                            onChange={(e) =>
                                              pickSpecialistSeat(
                                                ch.id,
                                                roleId,
                                                seatKey,
                                                e.target.value ? { model: e.target.value } : {},
                                              )
                                            }
                                          >
                                            <option value="">{!models ? 'Loading models?' : 'Default model'}</option>
                                            {models?.map((m) => (
                                              <option key={m.value} value={m.value}>
                                                {m.displayName}
                                              </option>
                                            ))}
                                          </Select>
                                          {models?.length === 0 && (
                                            <button
                                              type="button"
                                              className="ghost small"
                                              onClick={() => loadModels(seat.provider)}
                                            >
                                              Retry loading models
                                            </button>
                                          )}
                                          {selectedModel && selectedModel.efforts.length > 0 && (
                                            <>
                                              <span>Effort</span>
                                              <Select
                                                aria-label={`Effort for ${role?.name ?? roleId}`}
                                                data-testid={`gs-effort-${roleId}`}
                                                disabled={busy}
                                                value={seat.effort ?? ''}
                                                onChange={(e) =>
                                                  pickSpecialistSeat(ch.id, roleId, seatKey, {
                                                    model: seat.model,
                                                    ...(e.target.value
                                                      ? { effort: e.target.value as EffortLevel }
                                                      : {}),
                                                  })
                                                }
                                              >
                                                <option value="">Default effort</option>
                                                {selectedModel.efforts.map((e) => (
                                                  <option key={e} value={e}>
                                                    {e}
                                                  </option>
                                                ))}
                                              </Select>
                                            </>
                                          )}
                                        </>
                                      )}
                                    </div>
                                  )}
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </div>
                    </section>
                  )}
                </>
              ) : null}
            </div>
          ) : (
            <div className="gs-step-pane" data-testid="gs-step-review">
              {loading && !preview ? (
                <p className="gs-empty-note" role="status" data-testid="gs-loading">
                  Scanning project for preview...
                </p>
              ) : preview ? (
                <>
                  <section className="gs-review-card" aria-label="Change summary" data-testid="gs-review-summary">
                    <div className="gs-review-head">
                      <div>
                        <h3>
                          {loading
                            ? 'Updating preview...'
                            : selectedCount === 0 && unsupportedChanges.length === 0
                              ? `Up to date for ${STUDIO_MODE_INFO[mode].name}`
                              : isUpgrade
                                ? `Ready to apply ${selectedCount} ${selectedCount === 1 ? 'upgrade' : 'upgrades'}`
                                : `Ready to apply ${selectedCount} ${selectedCount === 1 ? 'change' : 'changes'}`}
                        </h3>
                        <p className="gs-section-sub">
                          {activeWsTitles.length > 0 ? activeWsTitles.join(' + ') : 'General project'} ·{' '}
                          {STUDIO_MODE_INFO[mode].name}
                          {preview.chats.length > 0
                            ? ` · ${mappedChatCount} of ${preview.chats.length} chats mapped`
                            : ''}
                        </p>
                      </div>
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
                        Refresh
                      </button>
                    </div>

                    {(bucketSummaries.length > 0 ||
                      selectedCreateChanges.length > 0 ||
                      unsupportedChanges.length > 0) && (
                      <ul className="gs-summary-rows">
                        {bucketSummaries.map((b) => (
                          <li key={b.id} className="gs-summary-row" data-testid={`gs-summary-${b.id}`}>
                            <div className="gs-summary-main">
                              <div className="gs-summary-title">
                                <strong>{b.title}</strong>
                                <span
                                  className={`gs-status-tag ${
                                    b.id === 'knowledge' ? 'is-knowledge' : b.id === 'roles' ? 'is-role' : 'is-skipped'
                                  }`}
                                >
                                  {b.selectedCount} of {b.totalCount} selected
                                </span>
                              </div>
                              <p className="gs-item-summary">{b.previewLine}</p>
                              {b.note && <span className="gs-summary-note">{b.note}</span>}
                            </div>
                            <button type="button" className="ghost small" onClick={() => setShowDetails(true)}>
                              Customize
                            </button>
                          </li>
                        ))}

                        {selectedCreateChanges.length > 0 && (
                          <li className="gs-summary-row" data-testid="gs-summary-create">
                            <div className="gs-summary-main">
                              <div className="gs-summary-title">
                                <strong>New specialist chats</strong>
                                <span className="gs-status-tag is-role">{selectedCreateChanges.length} selected</span>
                              </div>
                              <p className="gs-item-summary">
                                {selectedCreateChanges
                                  .map((c) => {
                                    if (!c.roleId) return c.label;
                                    const seat = activeCreateSeats[c.roleId];
                                    return [
                                      studioRole(c.roleId)?.name ?? c.label,
                                      joinableChoices.find((x) => x.key === createSeatKeys[c.roleId!])?.label,
                                      seat?.model ?? 'Default model',
                                      seat?.effort,
                                    ]
                                      .filter(Boolean)
                                      .join(' ? ');
                                  })
                                  .join(', ')}
                              </p>
                            </div>
                            <button type="button" className="ghost small" onClick={() => goStep('team')}>
                              Edit team
                            </button>
                          </li>
                        )}

                        {unsupportedChanges.length > 0 && (
                          <li className="gs-summary-row" data-testid="gs-summary-unsupported">
                            <div className="gs-summary-main">
                              <div className="gs-summary-title">
                                <strong>Not supported on this computer</strong>
                                <span className="gs-status-tag is-unsupported">
                                  {unsupportedChanges.length} skipped
                                </span>
                              </div>
                              <p className="gs-item-summary">{unsupportedChanges.map((u) => u.label).join(', ')}</p>
                            </div>
                            <button type="button" className="ghost small" onClick={() => setShowDetails(true)}>
                              Details
                            </button>
                          </li>
                        )}
                      </ul>
                    )}
                  </section>

                  {retainedCustomizations.length > 0 && (
                    <section
                      className="gs-retained-card"
                      aria-label="Retained customizations"
                      data-testid="gs-retained-customizations"
                    >
                      <div className="gs-retained-top">
                        <div className="gs-retained-copy">
                          <Icon name="shield" size={15} className="gs-ok-icon" />
                          <div>
                            <strong>What stays the same</strong>
                            <p className="gs-item-summary">
                              Your chat history, existing files and custom instructions stay in place.
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          className="ghost small"
                          aria-expanded={showRetained}
                          onClick={() => setShowRetained((v) => !v)}
                          data-testid="gs-toggle-retained"
                        >
                          {showRetained ? 'Hide details' : `View all (${retainedCustomizations.length})`}
                        </button>
                      </div>
                      {showRetained && (
                        <ul className="gs-retained-list" data-testid="gs-preserves">
                          {retainedCustomizations.map((item) => (
                            <li key={item.id} data-testid={`gs-retained-${item.category}`}>
                              <strong>{item.label}</strong>
                              <span>{item.detail}</span>
                            </li>
                          ))}
                        </ul>
                      )}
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

                  {missingWorkspace && (
                    <div className="gs-warning-box" role="status" data-testid="gs-missing-workspace-note">
                      <span>Tick the kind of project below to apply this setup.</span>
                    </div>
                  )}

                  {(previewBuckets.length > 0 || unsupportedChanges.length > 0) && (
                    <section className="gs-section" aria-label="Selective changes">
                      <div className="gs-disclosure">
                        <button
                          type="button"
                          className="gs-disclosure-btn"
                          aria-expanded={showDetails || missingWorkspace}
                          onClick={() => setShowDetails((v) => !v)}
                          data-testid="gs-toggle-details"
                        >
                          <Icon name={showDetails || missingWorkspace ? 'chevronDown' : 'chevronRight'} size={14} />
                          <span>Customize individual changes</span>
                          <span className="gs-disclosure-meta">
                            {selectedCount} of {selectableChanges.length} selected
                          </span>
                        </button>

                        {(showDetails || missingWorkspace) && (
                          <div className="gs-details-body" data-testid="gs-items-list">
                            <div className="gs-details-toolbar">
                              <span className="gs-item-summary">
                                Untick anything you want to skip. Role updates and knowledge packs can be applied
                                independently.
                              </span>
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

                            <div className="gs-buckets">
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
                                          <span className="gs-count-inline">
                                            ({bucketSelected} of {bucket.items.length})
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
                                                    className={`gs-status-tag ${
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
                                                  <span className="gs-item-meta">
                                                    {item.from ? `${item.from} -> ` : ''}
                                                    {item.to ?? ''}
                                                  </span>
                                                )}
                                                {item.files.length > 0 && (
                                                  <span className="gs-item-meta">
                                                    New files: {item.files.join(', ')}
                                                  </span>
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
                                        <span className="gs-count-inline">({unsupportedChanges.length})</span>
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
                                              <span className="gs-status-tag is-unsupported">Not supported</span>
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
                          </div>
                        )}
                      </div>
                    </section>
                  )}

                  <div className="gs-secondary-tools">
                    <WorkspaceChecks key={project.id} projectId={project.id} disabled={busy} />
                    {runs.length > 0 && (
                      <section className="gs-section" aria-label="Rollback history">
                        <div className="gs-disclosure">
                          <button
                            type="button"
                            className="gs-disclosure-btn"
                            aria-expanded={showHistory}
                            onClick={() => setShowHistory((v) => !v)}
                            data-testid="gs-toggle-rollback"
                          >
                            <Icon name={showHistory ? 'chevronDown' : 'chevronRight'} size={14} />
                            <span>Previous runs (rollback)</span>
                            <span className="gs-disclosure-meta">
                              {runs.length} {runs.length === 1 ? 'run' : 'runs'}
                            </span>
                          </button>
                          {showHistory && (
                            <ul className="gs-list gs-disclosure-list" data-testid="gs-rollback-list">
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
                        </div>
                      </section>
                    )}
                  </div>
                </>
              ) : null}
            </div>
          )}
        </div>

        {error && (
          <p className="create-job-error gs-error-bar" role="alert" data-testid="gs-error">
            {error}
          </p>
        )}

        <footer className="modal-foot gs-foot">
          <div className="gs-foot-left">
            {!showingOutcome && step !== 'workspace' && (
              <button type="button" className="ghost" disabled={busy} onClick={prevAction} data-testid="gs-step-back">
                <Icon name="chevronLeft" size={14} />
                Back
              </button>
            )}
            {!showingOutcome && preview?.status.state === 'upgrade' && (step === 'workspace' || step === 'review') && (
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

          {showingOutcome ? (
            <button type="button" className="primary" onClick={onClose} data-testid="gs-done">
              Done
            </button>
          ) : step === 'review' ? (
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
                  : isUpgrade
                    ? `Apply upgrade (${selectedCount})`
                    : `Apply setup (${selectedCount})`}
              </button>
            </>
          ) : (
            <>
              <button type="button" className="secondary" onClick={tryClose}>
                Cancel
              </button>
              <button type="button" className="primary" disabled={busy} onClick={nextAction} data-testid="gs-step-next">
                {step === 'workspace' ? 'Continue to team' : 'Review changes'}
                <Icon name="arrowRight" size={14} />
              </button>
            </>
          )}
        </footer>
      </div>
      {editing && (
        <BulkChats
          standalone
          chats={[editing]}
          busy={(id) => !!preview?.chats.find((c) => c.chatId === id)?.working}
          close={(done) => {
            setEditing(null);
            if (done)
              void loadPreviewNow(
                mode,
                assignmentsEdited.current ? assignments : undefined,
                activeCreateSeats,
                true,
                explicitWorkspaces,
              );
          }}
        />
      )}
    </dialog>
  );
}
