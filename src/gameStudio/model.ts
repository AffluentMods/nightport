// Pure state helpers for Game Studio setup, conversion, selective upgrades, and rollback.
// Zero Electron or DOM imports so unit tests can exercise every transition cleanly with fake data.
import { ENGINE_NAMES } from '../../electron/shared/game';
import {
  STUDIO_CHANGE_KINDS,
  STUDIO_MODE_INFO,
  STUDIO_ROLES,
  WORKSPACES,
  WORKSPACE_IDS,
  workspaceRoles,
  type StudioApply,
  type StudioApplied,
  type StudioChange,
  type StudioChangeKind,
  type StudioOutcome,
  type StudioPreview,
  type StudioRole,
  type StudioRoleId,
  type StudioSeat,
  type StudioStatus,
  type WorkspaceId,
} from './types';

export const CHANGE_KIND_LABELS: Record<string, string> = {
  mode: 'Workspaces and mode',
  engine: 'Engine and project setup',
  docs: 'Project design documentation',
  import: 'Import project knowledge',
  assign: 'Assign existing chats',
  create: 'Create missing specialists',
  team: 'Team coordination',
  testing: 'Automated verification and checks',
  brief: 'Role instructions',
  knowledge: 'Specialist knowledge packs',
};

const VALID_WORKSPACES = new Set<string>(WORKSPACE_IDS);

/** Deduplicates and canonically orders workspace IDs (matching WORKSPACE_IDS order). */
export function normalizeWorkspaces(ids: readonly WorkspaceId[] | null | undefined): WorkspaceId[] {
  if (!ids || ids.length === 0) return [];
  const seen = new Set<WorkspaceId>();
  for (const id of ids) {
    if (VALID_WORKSPACES.has(id)) seen.add(id);
  }
  return WORKSPACE_IDS.filter((id) => seen.has(id));
}

/** Toggles a workspace in a stackable selection, keeping at least one workspace selected. */
export function toggleWorkspaceSelection(current: readonly WorkspaceId[], id: WorkspaceId): WorkspaceId[] {
  const norm = normalizeWorkspaces(current);
  if (norm.includes(id)) {
    const rest = norm.filter((x) => x !== id);
    return rest.length > 0 ? rest : norm;
  }
  return normalizeWorkspaces([...norm, id]);
}

export function workspaceTitles(ids: readonly WorkspaceId[] | null | undefined): string[] {
  const norm = normalizeWorkspaces(ids);
  return norm.map((id) => WORKSPACES.find((w) => w.id === id)?.title ?? id);
}

/** Deduplicated verification checks and tools recommended across a stack of workspaces. */
export function summarizeWorkspaceCapabilities(ids: readonly WorkspaceId[] | null | undefined): {
  checks: string[];
  tools: string[];
} {
  const norm = normalizeWorkspaces(ids);
  const checks = new Set<string>();
  const tools = new Set<string>();
  for (const id of norm) {
    const ws = WORKSPACES.find((w) => w.id === id);
    if (!ws) continue;
    for (const c of ws.checks) checks.add(c);
    for (const t of ws.tools) tools.add(t);
  }
  return { checks: [...checks], tools: [...tools] };
}

/**
 * Filters STUDIO_ROLES by `workspaceRoles(workspaces)` while always preserving any role IDs
 * already assigned to existing chats so switching workspaces never drops an existing assignment.
 */
export function rolesForWorkspaces(
  workspaces: readonly WorkspaceId[] | null | undefined,
  preserveRoleIds: readonly (StudioRoleId | null | undefined)[] = [],
): StudioRole[] {
  const norm = normalizeWorkspaces(workspaces);
  const allowed = new Set<StudioRoleId>(norm.length > 0 ? workspaceRoles(norm) : STUDIO_ROLES.map((r) => r.id));
  for (const id of preserveRoleIds) {
    if (id) allowed.add(id);
  }
  return STUDIO_ROLES.filter((r) => allowed.has(r.id));
}

export function hasPendingUpgrade(status: StudioStatus | null | undefined): boolean {
  return status?.state === 'upgrade';
}

export function engineLabel(status: Pick<StudioStatus, 'engine' | 'engineVersion'> | null | undefined): string {
  if (!status?.engine) return 'No game engine detected yet';
  const base = ENGINE_NAMES[status.engine] ?? status.engine;
  return status.engineVersion ? `${base} ${status.engineVersion}` : base;
}

export function menuLabelForProject(status: StudioStatus | null | undefined): {
  label: string;
  hint: string;
} {
  const wsNames = workspaceTitles(status?.workspaces);
  if (!status || status.state === 'none' || status.state === 'ready') {
    return {
      label: 'Set up workspace',
      hint: status?.engine ? ENGINE_NAMES[status.engine] : 'Web, Mobile, Desktop, Game...',
    };
  }
  if (status.state === 'upgrade') {
    return { label: 'Upgrade workspace', hint: 'Update available' };
  }
  const modeTitle = status.mode ? STUDIO_MODE_INFO[status.mode].name : 'Studio';
  const summary = wsNames.length > 0 ? wsNames.slice(0, 2).join(' + ') : modeTitle;
  return { label: 'Workspace setup', hint: summary };
}

/** Splits preview changes into selectable supported items and read-only unsupported items. */
export function partitionChanges(changes: readonly StudioChange[]): {
  supported: StudioChange[];
  unsupported: StudioChange[];
} {
  const supported: StudioChange[] = [];
  const unsupported: StudioChange[] = [];
  for (const ch of changes) {
    if (ch.supported) supported.push(ch);
    else unsupported.push(ch);
  }
  return { supported, unsupported };
}

export type PreviewBucketId = 'setup' | 'roles' | 'knowledge';

export interface PreviewBucket {
  id: PreviewBucketId;
  title: string;
  subtitle: string;
  items: StudioChange[];
}

export function bucketForChangeKind(kind: StudioChangeKind | string): PreviewBucketId {
  if (kind === 'assign' || kind === 'brief') return 'roles';
  if (kind === 'knowledge' || kind === 'import') return 'knowledge';
  return 'setup';
}

export function knowledgeLayerLabel(changeId: string): string | null {
  if (!changeId.startsWith('knowledge:')) return null;
  const packId = changeId.slice('knowledge:'.length);
  if (packId === 'universal') return 'Universal layer';
  if (packId.startsWith('engine:')) return 'Engine layer';
  if (packId.startsWith('role:')) return 'Specialist layer';
  return 'Project layer';
}

/**
 * Separates supported non-create preview changes into three explicit buckets so users can
 * distinguish project setup, role/instruction updates, and independent knowledge pack updates.
 */
export function partitionPreviewBuckets(changes: readonly StudioChange[]): PreviewBucket[] {
  const byBucket: Record<PreviewBucketId, StudioChange[]> = {
    setup: [],
    roles: [],
    knowledge: [],
  };
  for (const ch of changes) {
    if (!ch.supported || ch.kind === 'create') continue;
    byBucket[bucketForChangeKind(ch.kind)].push(ch);
  }
  const defs: { id: PreviewBucketId; title: string; subtitle: string }[] = [
    {
      id: 'setup',
      title: 'Project and workspace setup',
      subtitle: 'Workspaces, studio mode, engine or platform tools, design docs, team wiring, and verification.',
    },
    {
      id: 'roles',
      title: 'Role and instruction updates',
      subtitle: 'Chat-to-specialist assignments and built-in role briefs (your custom role wording stays untouched).',
    },
    {
      id: 'knowledge',
      title: 'Knowledge pack updates (independent)',
      subtitle: 'Universal, workspace, engine, and specialist playbooks versioned separately from project migrations.',
    },
  ];
  return defs.filter((d) => byBucket[d.id].length > 0).map((d) => ({ ...d, items: byBucket[d.id] }));
}

export interface RetainedCustomization {
  id: string;
  category: 'custom-role' | 'active-team' | 'current-pack' | 'project-keep';
  label: string;
  detail: string;
}

/**
 * Collects every customization and existing asset guaranteed to be retained during setup or upgrade,
 * including per-chat custom roles (`ownRole`), active team tasks, current knowledge packs, and `preview.keeps`.
 */
export function collectRetainedCustomizations(
  preview: StudioPreview,
  formatName: (raw: string) => string = (s) => s,
): RetainedCustomization[] {
  const out: RetainedCustomization[] = [];
  for (const c of preview.chats) {
    if (c.ownRole) {
      out.push({
        id: `custom-role:${c.chatId}`,
        category: 'custom-role',
        label: `${formatName(c.title)} (${c.ownRole})`,
        detail: 'Your custom role instructions stay untouched; specialist job is added beside them.',
      });
    }
  }
  if (preview.team) {
    out.push({
      id: `active-team:${preview.team.id}`,
      category: 'active-team',
      label: `Existing team (${preview.team.openTasks} open ${preview.team.openTasks === 1 ? 'task' : 'tasks'})`,
      detail: 'Active team structure and in-progress tasks stay as they are.',
    });
  }
  const currentPacks = preview.status.packs.filter((p) => p.has !== null && p.has >= p.latest);
  if (currentPacks.length > 0) {
    out.push({
      id: 'current-packs',
      category: 'current-pack',
      label: `${currentPacks.length} up-to-date knowledge ${currentPacks.length === 1 ? 'pack' : 'packs'}`,
      detail: currentPacks.map((p) => `${p.title} v${p.has}`).join(', '),
    });
  }
  for (let i = 0; i < preview.keeps.length; i++) {
    out.push({
      id: `keep:${i}`,
      category: 'project-keep',
      label: preview.keeps[i]!,
      detail: 'Kept untouched during this run.',
    });
  }
  return out;
}

/** Groups changes in the canonical STUDIO_CHANGE_KINDS display order. */
export function groupChangesByKind(changes: readonly StudioChange[]): {
  kind: StudioChangeKind;
  title: string;
  items: StudioChange[];
}[] {
  const byKind = new Map<StudioChangeKind, StudioChange[]>();
  for (const ch of changes) {
    const arr = byKind.get(ch.kind);
    if (arr) arr.push(ch);
    else byKind.set(ch.kind, [ch]);
  }
  const out: { kind: StudioChangeKind; title: string; items: StudioChange[] }[] = [];
  for (const kind of STUDIO_CHANGE_KINDS) {
    const items = byKind.get(kind);
    if (items && items.length > 0) {
      out.push({ kind, title: CHANGE_KIND_LABELS[kind] ?? kind, items });
    }
  }
  return out;
}

/** Initial checkbox selection from a preview: strictly excludes unsupported changes and unseated creates. */
export function initialSelectedIds(
  preview: StudioPreview,
  createSeats: Readonly<Record<string, StudioSeat>>,
): Set<string> {
  const next = new Set<string>();
  for (const ch of preview.changes) {
    if (!ch.supported || !ch.selected) continue;
    if (ch.needsSeat && (!ch.roleId || !createSeats[ch.roleId])) continue;
    next.add(ch.id);
  }
  return next;
}

/** Initial existing-chat mapping from a preview: keeps assigned role, uses high/medium suggestions, leaves low unticked. */
export function initialChatAssignments(preview: StudioPreview): Record<number, StudioRoleId | null> {
  const map: Record<number, StudioRoleId | null> = {};
  for (const c of preview.chats) {
    if (c.roleId) map[c.chatId] = c.roleId;
    else if (c.suggestion && c.suggestion.sure !== 'low') map[c.chatId] = c.suggestion.roleId;
    else map[c.chatId] = null;
  }
  return map;
}

/** Whether a change can currently be ticked and applied. */
export function canSelectChange(
  ch: StudioChange,
  createSeats: Readonly<Record<string, StudioSeat>>,
): { ok: boolean; reason: string | null } {
  if (!ch.supported) return { ok: false, reason: ch.reason || 'Not supported on this project yet.' };
  if (ch.needsSeat && (!ch.roleId || !createSeats[ch.roleId])) {
    return { ok: false, reason: 'Pick an AI for this specialist before selecting it.' };
  }
  return { ok: true, reason: null };
}

/**
 * Builds an explicit selective StudioApply payload.
 * Never includes unsupported changes or create steps missing a chosen AI seat, and pairs every
 * selected change with its exact preview `stamp`.
 */
export function buildApplyPayload(
  preview: StudioPreview,
  requestId: string,
  selectedIds: ReadonlySet<string>,
  assignments: Readonly<Record<number, StudioRoleId | null>>,
  createSeats: Readonly<Record<string, StudioSeat>>,
  workspaces?: readonly WorkspaceId[],
): StudioApply {
  const changes: { id: string; stamp: string }[] = [];
  const create: { roleId: StudioRoleId; seat: StudioSeat }[] = [];
  const addedCreateRoles = new Set<StudioRoleId>();

  for (const ch of preview.changes) {
    if (!selectedIds.has(ch.id)) continue;
    if (!canSelectChange(ch, createSeats).ok) continue;
    changes.push({ id: ch.id, stamp: ch.stamp });
    if (ch.kind === 'create' && ch.roleId && createSeats[ch.roleId] && !addedCreateRoles.has(ch.roleId)) {
      addedCreateRoles.add(ch.roleId);
      create.push({ roleId: ch.roleId, seat: createSeats[ch.roleId]! });
    }
  }

  const assignmentList = preview.chats.map((c) => ({
    chatId: c.chatId,
    roleId:
      assignments[c.chatId] ??
      (selectedIds.has('assign:' + c.chatId) && !c.roleId ? c.suggestion?.roleId : null) ??
      null,
  }));

  const effectiveWorkspaces = normalizeWorkspaces(workspaces ?? preview.workspaces);

  return {
    projectId: preview.projectId,
    requestId,
    mode: preview.mode,
    ...(effectiveWorkspaces.length > 0 ? { workspaces: effectiveWorkspaces } : {}),
    assignments: assignmentList,
    ...(create.length > 0 ? { create } : {}),
    changes,
  };
}

export interface OutcomeSummary {
  done: number;
  skipped: number;
  failed: number;
  /** True only when at least one change completed and zero failed. */
  allDone: boolean;
  /** Honest summary line that never claims failed or skipped-only outcomes succeeded. */
  headline: string;
}

export function summarizeOutcomes(outcomes: readonly StudioOutcome[], actionVerb = 'Applied'): OutcomeSummary {
  let done = 0;
  let skipped = 0;
  let failed = 0;
  for (const o of outcomes) {
    if (o.result === 'done') done++;
    else if (o.result === 'skipped') skipped++;
    else if (o.result === 'failed') failed++;
  }
  const allDone = done > 0 && failed === 0 && skipped === 0;
  let headline: string;
  if (failed > 0 && done === 0) {
    headline = `No changes completed (${failed} failed${skipped > 0 ? `, ${skipped} skipped` : ''})`;
  } else if (failed > 0 || skipped > 0) {
    const parts = [
      done > 0 ? `${done} done` : null,
      skipped > 0 ? `${skipped} skipped` : null,
      failed > 0 ? `${failed} failed` : null,
    ].filter(Boolean);
    headline = `Finished with partial results: ${parts.join(', ')}`;
  } else if (done > 0) {
    headline = `${actionVerb} ${done} ${done === 1 ? 'change' : 'changes'}`;
  } else {
    headline = 'No changes were made';
  }
  return { done, skipped, failed, allDone, headline };
}

/**
 * Returns ONLY the create seats for `create:<roleId>` changes currently ticked in `selectedIds`.
 * Convenience seat picks for unticked specialists stay in UI memory and are never sent to preview or apply.
 */
export function selectedCreateSeats(
  changes: readonly StudioChange[],
  selectedIds: ReadonlySet<string>,
  allSeats: Readonly<Record<string, StudioSeat>>,
): Record<string, StudioSeat> {
  const active: Record<string, StudioSeat> = {};
  for (const ch of changes) {
    if (ch.kind !== 'create' || !ch.supported || !ch.roleId) continue;
    if (!selectedIds.has(ch.id)) continue;
    const seat = allSeats[ch.roleId];
    if (seat) active[ch.roleId] = seat;
  }
  return active;
}

export function runStateLabel(state: 'applied' | 'cut' | 'undone'): string {
  if (state === 'cut') return 'Stopped halfway';
  if (state === 'undone') return 'Undone';
  return 'Applied';
}

export function summarizeRollback(outcomes: readonly StudioOutcome[]): OutcomeSummary {
  let done = 0;
  let skipped = 0;
  let failed = 0;
  for (const o of outcomes) {
    if (o.result === 'done') done++;
    else if (o.result === 'skipped') skipped++;
    else if (o.result === 'failed') failed++;
  }
  const allDone = failed === 0 && (done > 0 || skipped > 0);
  let headline: string;
  if (failed > 0 && done === 0) {
    headline = `Rollback failed (${failed} failed${skipped > 0 ? `, ${skipped} kept` : ''})`;
  } else if (failed > 0) {
    headline = `Rolled back with errors: ${done} restored, ${failed} failed${skipped > 0 ? `, ${skipped} kept` : ''}`;
  } else if (done > 0 && skipped > 0) {
    headline = `Restored ${done} ${done === 1 ? 'change' : 'changes'} (${skipped} kept because ${skipped === 1 ? 'it' : 'they'} changed since)`;
  } else if (done > 0) {
    headline = `Restored ${done} ${done === 1 ? 'change' : 'changes'}`;
  } else if (skipped > 0) {
    headline = `Nothing undone (${skipped} kept because ${skipped === 1 ? 'it' : 'they'} changed since)`;
  } else {
    headline = 'Nothing to roll back';
  }
  return { done, skipped, failed, allDone, headline };
}

export function summarizeApplied(res: StudioApplied): OutcomeSummary {
  return summarizeOutcomes(res.outcomes, 'Applied');
}

/** "2 knowledge packs to add, 1 to update", from what this preview would really do; '' when there is nothing. */
export function knowledgeWords(preview: Pick<StudioPreview, 'changes'> | null | undefined): string {
  const packs = preview?.changes.filter((c) => c.kind === 'knowledge') ?? [];
  const add = packs.filter((c) => c.from === null).length;
  const update = packs.length - add;
  const name = (n: number) => `${n} knowledge ${n === 1 ? 'pack' : 'packs'}`;
  if (!packs.length) return '';
  if (!add) return `${name(update)} to update`;
  return `${name(add)} to add${update ? `, ${update} to update` : ''}`;
}

export function formatStudioVersion(from: number | null, to: number): string {
  if (from === null) return `Studio v${to}`;
  if (from === to) return `Studio v${to} (current)`;
  return `Studio v${from} -> v${to}`;
}

export type SetupStepId = 'workspace' | 'team' | 'review';

export const SETUP_STEPS: readonly { id: SetupStepId; num: number; title: string }[] = [
  { id: 'workspace', num: 1, title: 'Project type & workflow' },
  { id: 'team', num: 2, title: 'Team & chats' },
  { id: 'review', num: 3, title: 'Review & apply' },
];

/**
 * Picks the opening step: existing upgrades jump straight to Review & apply so upgrading is one
 * click (with Steps 1 and 2 one click away in the stepper), while new setups start on Step 1.
 */
export function initialSetupStep(
  status: Pick<StudioStatus, 'state'> | null | undefined,
  requestedProfiles?: readonly WorkspaceId[],
): SetupStepId {
  if (status?.state === 'upgrade' && (!requestedProfiles || requestedProfiles.length === 0)) {
    return 'review';
  }
  return 'workspace';
}

export interface ReviewBucketSummary {
  id: PreviewBucketId;
  title: string;
  selectedCount: number;
  totalCount: number;
  previewLine: string;
  note: string | null;
}

/** Concise one-line summaries per change bucket for Step 3 before expanding advanced details. */
export function summarizeReviewBuckets(
  buckets: readonly PreviewBucket[],
  selectedIds: ReadonlySet<string>,
): ReviewBucketSummary[] {
  return buckets.map((bucket) => {
    const picked = bucket.items.filter((i) => selectedIds.has(i.id));
    const names = (picked.length > 0 ? picked : bucket.items).map((i) => i.label);
    const previewLine =
      names.length <= 2 ? names.join(', ') : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
    const note =
      bucket.id === 'knowledge'
        ? 'Versioned separately from project migrations'
        : bucket.id === 'roles'
          ? 'Custom role instructions stay untouched'
          : null;
    return {
      id: bucket.id,
      title: bucket.title,
      selectedCount: picked.length,
      totalCount: bucket.items.length,
      previewLine,
      note,
    };
  });
}

/** The line under "What are you building?": still looking in the folder, or what came of it. */
export function scanWords(scanning: boolean, detected: number | null): string {
  if (scanning) return 'Looking through the folder to see what it is. You can choose already.';
  if (detected === null) return 'Choose all that fit.';
  if (detected === 0) return 'Nothing in the folder says what it is. Choose all that fit.';
  return 'Choose all that fit. You can change the detected types.';
}

/** Short one-line subtitles for the three steps in the top stepper bar. */
export function stepSubtitles(input: {
  workspaces: readonly WorkspaceId[];
  mode: StudioPreview['mode'];
  chatCount: number;
  mappedCount: number;
  createCount: number;
  selectedCount: number;
  loading: boolean;
  hasPreview: boolean;
}): Record<SetupStepId, string> {
  const ws = workspaceTitles(input.workspaces);
  const wsLabel =
    ws.length === 0 ? 'Choose project type' : ws.length <= 2 ? ws.join(' + ') : `${ws[0]} + ${ws.length - 1} more`;
  const modeName = STUDIO_MODE_INFO[input.mode].name;

  let teamLabel: string;
  if (input.chatCount === 0 && input.createCount === 0) {
    teamLabel = 'Optional specialists';
  } else if (input.chatCount === 0) {
    teamLabel = `${input.createCount} new ${input.createCount === 1 ? 'specialist' : 'specialists'}`;
  } else if (input.createCount > 0) {
    teamLabel = `${input.mappedCount} of ${input.chatCount} mapped, +${input.createCount} new`;
  } else {
    teamLabel = `${input.mappedCount} of ${input.chatCount} ${input.chatCount === 1 ? 'chat' : 'chats'} mapped`;
  }

  let reviewLabel: string;
  if (input.loading && !input.hasPreview) {
    reviewLabel = 'Scanning project...';
  } else if (input.loading) {
    reviewLabel = 'Updating preview...';
  } else if (input.selectedCount === 0) {
    reviewLabel = 'Nothing selected';
  } else {
    reviewLabel = `${input.selectedCount} ${input.selectedCount === 1 ? 'change' : 'changes'} ready`;
  }

  return {
    workspace: `${wsLabel} · ${modeName}`,
    team: teamLabel,
    review: reviewLabel,
  };
}

/** Canonical key of current preview inputs so Apply can verify preview matches live UI state. */
export function previewInputsKey(
  mode: StudioPreview['mode'],
  assignments: Readonly<Record<number, StudioRoleId | null>>,
  createSeats: Readonly<Record<string, StudioSeat>>,
  workspaces?: readonly WorkspaceId[],
): string {
  const sortedWorkspaces = normalizeWorkspaces(workspaces);
  const sortedAssignments = Object.keys(assignments)
    .map(Number)
    .sort((a, b) => a - b)
    .map((id) => [id, assignments[id] ?? null]);
  const sortedSeats = Object.keys(createSeats)
    .sort()
    .map((roleId) => {
      const s = createSeats[roleId]!;
      return [
        roleId,
        s.provider,
        s.claudeAccount ?? null,
        s.codexAccount ?? null,
        s.profileId ?? null,
        s.model ?? null,
        s.effort ?? null,
      ];
    });
  return JSON.stringify({
    mode,
    workspaces: sortedWorkspaces,
    assignments: sortedAssignments,
    createSeats: sortedSeats,
  });
}

/**
 * Pure bulk selection update that records explicit user intent in `touchedTicks` for every affected
 * row. `clear` records `false` for EVERY change (including `create` specialists); `select_all`
 * selects only non-create supported changes and never auto-enables missing specialists.
 */
export function applyBulkSelection(
  changes: readonly StudioChange[],
  currentSelected: ReadonlySet<string>,
  touchedTicks: Map<string, boolean>,
  action: 'select_all' | 'clear' | 'select_ids' | 'clear_ids',
  ids?: readonly string[],
): Set<string> {
  const next = new Set(currentSelected);
  if (action === 'clear') {
    for (const ch of changes) touchedTicks.set(ch.id, false);
    for (const id of currentSelected) touchedTicks.set(id, false);
    next.clear();
    return next;
  }
  if (action === 'select_all') {
    for (const ch of changes) {
      if (ch.supported && ch.kind !== 'create') {
        next.add(ch.id);
        touchedTicks.set(ch.id, true);
      }
    }
    return next;
  }
  const target = new Set(ids ?? []);
  for (const ch of changes) {
    if (!target.has(ch.id)) continue;
    if (action === 'select_ids') {
      if (ch.supported && ch.kind !== 'create') {
        next.add(ch.id);
        touchedTicks.set(ch.id, true);
      }
    } else {
      next.delete(ch.id);
      touchedTicks.set(ch.id, false);
    }
  }
  return next;
}

/**
 * Reconciles selected change IDs after a preview refresh while honoring every explicit user tick
 * (including bulk Clear / Select all / individual create specialist choices).
 */
export function reconcileSelectionOnPreview(
  preview: StudioPreview,
  currentSelected: ReadonlySet<string>,
  touchedTicks: ReadonlyMap<string, boolean>,
  createSeats: Readonly<Record<string, StudioSeat>>,
  preserveSelection: boolean,
): Set<string> {
  const defaults = initialSelectedIds(preview, createSeats);
  const merged = new Set<string>();
  for (const ch of preview.changes) {
    if (!canSelectChange(ch, createSeats).ok) continue;
    const explicit = touchedTicks.get(ch.id);
    if (explicit !== undefined) {
      if (explicit) merged.add(ch.id);
    } else if (preserveSelection ? currentSelected.has(ch.id) || defaults.has(ch.id) : defaults.has(ch.id)) {
      merged.add(ch.id);
    }
  }
  return merged;
}

/**
 * Race-safe preview request coordinator with debounce + immediate cancellation/invalidation.
 * - `schedule` immediately cancels any prior timer, invalidates in-flight requests, and marks pending.
 * - `runNow` immediately cancels any pending timer and invalidates prior requests so an older timer
 *   can never fire later and overwrite a newer mode or selection.
 */
export class PreviewCoordinator<TInput, TResult> {
  private seq = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pending = false;

  constructor(
    private readonly execute: (input: TInput) => Promise<TResult>,
    private readonly handlers: {
      onPendingChange(pending: boolean): void;
      onResult(result: TResult, input: TInput): void;
      onError(error: unknown, input: TInput): void;
    },
    private readonly debounceMs = 180,
  ) {}

  isPending(): boolean {
    return this.pending;
  }

  private setPending(next: boolean): void {
    if (this.pending === next) return;
    this.pending = next;
    this.handlers.onPendingChange(next);
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  schedule(input: TInput): void {
    this.clearTimer();
    // Invalidate any in-flight preview immediately and mark pending across the debounce gap.
    const ticket = ++this.seq;
    this.setPending(true);
    this.timer = setTimeout(() => {
      this.timer = null;
      if (ticket !== this.seq) return;
      void this.dispatch(ticket, input);
    }, this.debounceMs);
  }

  runNow(input: TInput): Promise<void> {
    this.clearTimer();
    const ticket = ++this.seq;
    this.setPending(true);
    return this.dispatch(ticket, input);
  }

  dispose(): void {
    this.clearTimer();
    this.seq++;
    this.setPending(false);
  }

  private async dispatch(ticket: number, input: TInput): Promise<void> {
    try {
      const res = await this.execute(input);
      if (ticket !== this.seq) return;
      this.handlers.onResult(res, input);
    } catch (err) {
      if (ticket !== this.seq) return;
      this.handlers.onError(err, input);
    } finally {
      if (ticket === this.seq) this.setPending(false);
    }
  }
}
