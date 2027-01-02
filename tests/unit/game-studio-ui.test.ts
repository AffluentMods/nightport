import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Project } from '../../electron/shared/types';
import {
  PreviewCoordinator,
  SETUP_STEPS,
  applyBulkSelection,
  buildApplyPayload,
  canSelectChange,
  collectRetainedCustomizations,
  engineLabel,
  formatStudioVersion,
  groupChangesByKind,
  hasPendingUpgrade,
  initialChatAssignments,
  initialSelectedIds,
  initialSetupStep,
  knowledgeLayerLabel,
  knowledgeWords,
  menuLabelForProject,
  normalizeWorkspaces,
  partitionChanges,
  partitionPreviewBuckets,
  previewInputsKey,
  reconcileSelectionOnPreview,
  rolesForWorkspaces,
  runStateLabel,
  selectedCreateSeats,
  summarizeApplied,
  summarizeOutcomes,
  summarizeReviewBuckets,
  summarizeRollback,
  stepSubtitles,
  summarizeWorkspaceCapabilities,
  toggleWorkspaceSelection,
} from '../../src/gameStudio/model';
import {
  STUDIO_MODES,
  STUDIO_MODE_INFO,
  STUDIO_ROLES,
  STUDIO_ROLE_IDS,
  WORKSPACES,
  WORKSPACE_IDS,
  type GameStudioClient,
  type StudioChange,
  type StudioPreview,
  type StudioSeat,
  type StudioStatus,
} from '../../src/gameStudio/types';
import { defaultGameStudioClient } from '../../src/gameStudio/client';

function fakeStatus(overrides: Partial<StudioStatus> = {}): StudioStatus {
  return {
    projectId: 101,
    state: 'ready',
    engine: 'unreal',
    engineVersion: '5.9',
    mode: null,
    version: null,
    latestVersion: 1,
    packs: [
      { id: 'universal', title: 'Universal game craft', has: null, latest: 1, news: 'Initial pack' },
      { id: 'engine:unreal', title: 'Unreal Engine workflows', has: null, latest: 1, news: 'Initial pack' },
    ],
    members: [],
    news: [],
    lastRunId: null,
    ...overrides,
  };
}

function fakePreview(overrides: Partial<StudioPreview> = {}): StudioPreview {
  const status = overrides.status ?? fakeStatus();
  return {
    projectId: status.projectId,
    kind: 'setup',
    mode: 'studio',
    status,
    chatCount: 3,
    activeCount: 1,
    chats: [
      {
        chatId: 10,
        title: 'Combat prototype',
        provider: 'claude',
        working: true,
        messages: 42,
        roleId: null,
        ownRole: null,
        suggestion: { roleId: 'gameplay', sure: 'high', reason: 'Edited movement and combat code' },
      },
      {
        chatId: 11,
        title: 'Harbor map',
        provider: 'codex',
        working: false,
        messages: 18,
        roleId: 'world',
        ownRole: 'Map owner',
        suggestion: null,
      },
      {
        chatId: 12,
        title: 'Random notes',
        provider: 'gemini',
        working: false,
        messages: 4,
        roleId: null,
        ownRole: null,
        suggestion: { roleId: 'audio', sure: 'low', reason: 'Mentioned sound once' },
      },
    ],
    team: null,
    roles: [
      { roleId: 'studio-lead', chatIds: [], wanted: true, missing: true },
      { roleId: 'gameplay', chatIds: [10], wanted: true, missing: false },
      { roleId: 'world', chatIds: [11], wanted: true, missing: false },
      { roleId: 'reviewer', chatIds: [], wanted: true, missing: true },
      { roleId: 'playtester', chatIds: [], wanted: true, missing: true },
    ],
    changes: [
      {
        id: 'engine',
        kind: 'engine',
        label: 'Configure Unreal Engine profile',
        detail: 'Assigns the Game / Steam profile and enables Unreal checks.',
        from: 'General',
        to: 'Game / Steam (Unreal 5.9)',
        files: [],
        supported: true,
        reason: null,
        selected: true,
        chatId: null,
        roleId: null,
        needsSeat: false,
        stamp: 's-engine',
      },
      {
        id: 'docs:vision',
        kind: 'docs',
        label: 'Create game design vision note',
        detail: 'Writes a living vision card without modifying existing files.',
        from: null,
        to: 'docs/game/vision.md',
        files: ['docs/game/vision.md'],
        supported: true,
        reason: null,
        selected: true,
        chatId: null,
        roleId: null,
        needsSeat: false,
        stamp: 's-doc',
      },
      {
        id: 'testing',
        kind: 'testing',
        label: 'Enable automated engine playtests',
        detail: 'Requires Unreal Engine installed on this PC.',
        from: null,
        to: null,
        files: [],
        supported: false,
        reason: 'Unreal Engine executable was not found on this PC.',
        selected: true,
        chatId: null,
        roleId: null,
        needsSeat: false,
        stamp: 's-testing',
      },
      {
        id: 'create:reviewer',
        kind: 'create',
        label: 'Create Reviewer specialist',
        detail: 'Starts an independent reviewer chat for finished tasks.',
        from: null,
        to: 'Reviewer',
        files: [],
        supported: true,
        reason: null,
        selected: true,
        chatId: null,
        roleId: 'reviewer',
        needsSeat: true,
        stamp: 's-create-rev',
      },
      {
        id: 'knowledge:universal',
        kind: 'knowledge',
        label: 'Attach Universal game craft v1',
        detail: 'Indexes specialist game-dev playbooks independently of studio migrations.',
        from: 'none',
        to: 'v1',
        files: [],
        supported: true,
        reason: null,
        selected: true,
        chatId: null,
        roleId: null,
        needsSeat: false,
        stamp: 's-know',
      },
    ],
    keeps: ['All 3 existing chats and history', 'Custom role instructions', 'Existing project files'],
    warnings: ['One chat is currently active; its running turn stays untouched.'],
    ...overrides,
  };
}

describe('Game Studio contract parity and labels', () => {
  it('defines all specialist role IDs, all 13 stackable workspaces, valid mode rosters, and preserves GAME_ROLES', async () => {
    expect(STUDIO_ROLE_IDS.length).toBeGreaterThanOrEqual(25);
    expect(STUDIO_ROLES.map((r) => r.id)).toEqual([...STUDIO_ROLE_IDS]);
    expect(WORKSPACE_IDS).toHaveLength(13);
    expect(WORKSPACES.map((w) => w.id)).toEqual([...WORKSPACE_IDS]);
    const prevWin = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = { switchboard: {} };
    try {
      const { GAME_ROLES } = await import('../../src/teams');
      // GAME_ROLES in src/teams.ts stays filtered strictly to the original game specialist roles (no software roles).
      expect(GAME_ROLES.map((r) => r.id)).toEqual([
        'gameplay',
        'world',
        'artist-3d',
        'animator',
        'ui-ux',
        'vfx',
        'audio',
        'systems',
        'performance',
        'reviewer',
        'playtester',
      ]);
    } finally {
      if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = prevWin;
    }
    const valid = new Set<string>(STUDIO_ROLE_IDS);
    for (const mode of STUDIO_MODES) {
      const info = STUDIO_MODE_INFO[mode];
      expect(info.roles.length).toBeGreaterThan(0);
      for (const id of info.roles) expect(valid.has(id)).toBe(true);
    }
  });

  it('says how much knowledge comes along and how much is newer, from the changes themselves', () => {
    const pack = (from: string | null, kind = 'knowledge') => ({ kind, from }) as StudioChange;
    expect(knowledgeWords(null)).toBe('');
    expect(knowledgeWords({ changes: [pack(null, 'docs')] })).toBe('');
    expect(knowledgeWords({ changes: [pack(null)] })).toBe('1 knowledge pack to add');
    expect(knowledgeWords({ changes: [pack('Version 1'), pack('Version 1')] })).toBe('2 knowledge packs to update');
    expect(knowledgeWords({ changes: [pack(null), pack(null), pack('Version 1')] })).toBe(
      '2 knowledge packs to add, 1 to update',
    );
  });

  it('computes accurate menu labels, upgrade flags and engine names', () => {
    const ready = fakeStatus({ state: 'ready', engine: 'unreal', engineVersion: '5.9' });
    expect(hasPendingUpgrade(ready)).toBe(false);
    expect(menuLabelForProject(ready)).toEqual({ label: 'Set up this project', hint: 'Unreal Engine' });
    expect(engineLabel(ready)).toBe('Unreal Engine 5.9');

    const upgrade = fakeStatus({
      state: 'upgrade',
      mode: 'studio_pro',
      version: 1,
      latestVersion: 2,
      packs: [
        { id: 'universal', title: 'Universal', has: 1, latest: 1, news: '' },
        { id: 'role:world', title: 'World', has: 1, latest: 2, news: 'Lighting tips' },
      ],
    });
    expect(hasPendingUpgrade(upgrade)).toBe(true);
    expect(menuLabelForProject(upgrade)).toEqual({ label: 'Update the setup', hint: 'Update available' });
    expect(formatStudioVersion(1, 2)).toBe('Studio v1 -> v2');

    const current = fakeStatus({
      state: 'current',
      mode: 'quick',
      workspaces: ['web', 'backend'],
      version: 2,
      latestVersion: 2,
      packs: [],
    });
    expect(hasPendingUpgrade(current)).toBe(false);
    expect(menuLabelForProject(current)).toEqual({ label: 'The setup of this project', hint: 'Websites + Backend' });
    expect(formatStudioVersion(2, 2)).toBe('Studio v2 (current)');
  });

  it('stacks workspaces, filters roles while preserving existing assignments, and includes workspaces in input keys and apply payloads', () => {
    // Stacking and toggling never drops to zero workspaces.
    expect(toggleWorkspaceSelection(['web'], 'web')).toEqual(['web']);
    const stacked = toggleWorkspaceSelection(['web'], 'backend');
    expect(stacked).toEqual(['web', 'backend']);
    expect(normalizeWorkspaces(['backend', 'web', 'web'])).toEqual(['web', 'backend']);

    // Capabilities aggregate checks and tools without duplicates.
    const caps = summarizeWorkspaceCapabilities(['web', 'backend']);
    expect(caps.checks).toEqual(expect.arrayContaining(['Keyboard navigation', 'API contract', 'Migration rehearsal']));
    expect(caps.tools).toEqual(expect.arrayContaining(['Playwright', 'Local database']));

    // Role filtering keeps workspaceRoles AND preserves any existing non-matching chat assignment (e.g. world).
    const filtered = rolesForWorkspaces(['web', 'backend'], ['world']);
    const ids = filtered.map((r) => r.id);
    expect(ids).toEqual(
      expect.arrayContaining(['studio-lead', 'frontend', 'backend', 'data', 'platform', 'qa', 'reviewer', 'world']),
    );
    expect(ids).not.toContain('animator');
    expect(ids).not.toContain('vfx');

    // previewInputsKey and buildApplyPayload both carry workspaces.
    expect(previewInputsKey('studio', {}, {}, ['web'])).not.toBe(
      previewInputsKey('studio', {}, {}, ['web', 'backend']),
    );
    const preview = fakePreview({ workspaces: ['web', 'backend'] });
    const payload = buildApplyPayload(preview, 'req-ws', new Set(['engine']), {}, {}, ['web', 'backend']);
    expect(payload.workspaces).toEqual(['web', 'backend']);
  });
});

describe('Game Studio preview selection, chat mapping, and selective apply', () => {
  it('never pre-selects unsupported changes or unseated specialist creations', () => {
    const preview = fakePreview();
    const { supported, unsupported } = partitionChanges(preview.changes);
    expect(unsupported.map((c) => c.id)).toEqual(['testing']);
    expect(supported.map((c) => c.id)).toEqual(['engine', 'docs:vision', 'create:reviewer', 'knowledge:universal']);

    const initialNoSeats = initialSelectedIds(preview, {});
    expect(initialNoSeats.has('engine')).toBe(true);
    expect(initialNoSeats.has('docs:vision')).toBe(true);
    expect(initialNoSeats.has('knowledge:universal')).toBe(true);
    expect(initialNoSeats.has('testing')).toBe(false);
    expect(initialNoSeats.has('create:reviewer')).toBe(false);

    const testingChange = preview.changes.find((c) => c.id === 'testing')!;
    expect(canSelectChange(testingChange, {})).toEqual({
      ok: false,
      reason: 'Unreal Engine executable was not found on this PC.',
    });

    const createChange = preview.changes.find((c) => c.id === 'create:reviewer')!;
    expect(canSelectChange(createChange, {}).ok).toBe(false);
    expect(canSelectChange(createChange, { reviewer: { provider: 'codex' } }).ok).toBe(true);

    const grouped = groupChangesByKind(supported);
    expect(grouped.map((g) => g.kind)).toEqual(['engine', 'docs', 'create', 'knowledge']);
  });

  it('distinguishes project setup, role updates, and independent knowledge updates and lists retained customizations', () => {
    const preview = fakePreview({
      team: { id: 7, leadChatId: 10, builders: [11], openTasks: 3 },
      status: fakeStatus({
        state: 'upgrade',
        mode: 'studio',
        version: 1,
        latestVersion: 2,
        packs: [
          { id: 'universal', title: 'Universal game craft', has: 1, latest: 1, news: '' },
          { id: 'role:world', title: 'World builder craft', has: 1, latest: 2, news: 'Lighting and sightlines' },
        ],
      }),
      changes: [
        {
          id: 'engine',
          kind: 'engine',
          label: 'Configure Unreal Engine',
          detail: 'Sets profile.',
          from: null,
          to: 'Unreal',
          files: [],
          supported: true,
          reason: null,
          selected: true,
          chatId: null,
          roleId: null,
          needsSeat: false,
          stamp: 's1',
        },
        {
          id: 'brief:10',
          kind: 'brief',
          label: 'Update Gameplay engineer brief',
          detail: 'Refreshes built-in brief to v2.',
          from: 'v1',
          to: 'v2',
          files: [],
          supported: true,
          reason: null,
          selected: true,
          chatId: 10,
          roleId: 'gameplay',
          needsSeat: false,
          stamp: 's2',
        },
        {
          id: 'knowledge:role:world',
          kind: 'knowledge',
          label: 'Update World builder craft',
          detail: 'Independent playbook update.',
          from: 'v1',
          to: 'v2',
          files: [],
          supported: true,
          reason: null,
          selected: true,
          chatId: null,
          roleId: 'world',
          needsSeat: false,
          stamp: 's3',
        },
      ],
    });

    const buckets = partitionPreviewBuckets(preview.changes);
    expect(buckets.map((b) => b.id)).toEqual(['setup', 'roles', 'knowledge']);
    expect(buckets.find((b) => b.id === 'roles')?.items.map((i) => i.id)).toEqual(['brief:10']);
    expect(buckets.find((b) => b.id === 'knowledge')?.items.map((i) => i.id)).toEqual(['knowledge:role:world']);

    expect(knowledgeLayerLabel('knowledge:universal')).toBe('Universal layer');
    expect(knowledgeLayerLabel('knowledge:engine:unreal')).toBe('Engine layer');
    expect(knowledgeLayerLabel('knowledge:role:world')).toBe('Specialist layer');
    expect(knowledgeLayerLabel('brief:10')).toBeNull();

    const retained = collectRetainedCustomizations(preview);
    expect(retained.map((r) => r.category)).toContain('custom-role');
    expect(retained.find((r) => r.category === 'custom-role')?.label).toContain('Map owner');
    expect(retained.map((r) => r.category)).toContain('active-team');
    expect(retained.find((r) => r.category === 'active-team')?.label).toContain('3 open tasks');
    expect(retained.map((r) => r.category)).toContain('current-pack');
    expect(retained.find((r) => r.category === 'current-pack')?.detail).toContain('Universal game craft v1');
    expect(retained.filter((r) => r.category === 'project-keep')).toHaveLength(3);
  });

  it('maps existing chats safely (leaving low-confidence suggestions unticked) and strips unsupported or unseated items from apply payloads', () => {
    const preview = fakePreview();
    const assignments = initialChatAssignments(preview);
    expect(assignments).toEqual({
      10: 'gameplay',
      11: 'world',
      12: null,
    });

    // Even if a caller forcefully puts unsupported ('testing') or unseated ('create:reviewer') in selectedIds,
    // buildApplyPayload refuses to include them.
    const forced = new Set(['engine', 'testing', 'create:reviewer', 'knowledge:universal']);
    const payloadWithoutSeat = buildApplyPayload(preview, 'req-1', forced, assignments, {});
    expect(payloadWithoutSeat.changes).toEqual([
      { id: 'engine', stamp: 's-engine' },
      { id: 'knowledge:universal', stamp: 's-know' },
    ]);
    expect(payloadWithoutSeat.create).toBeUndefined();
    expect(payloadWithoutSeat.requestId).toBe('req-1');

    // Once an explicit AI seat is chosen for reviewer, create:reviewer is included cleanly.
    const seats: Record<string, StudioSeat> = { reviewer: { provider: 'codex' } };
    const payloadWithSeat = buildApplyPayload(preview, 'req-2', forced, { ...assignments, 12: 'playtester' }, seats);
    expect(payloadWithSeat.changes.map((c) => c.id)).toEqual(['engine', 'create:reviewer', 'knowledge:universal']);
    expect(payloadWithSeat.create).toEqual([{ roleId: 'reviewer', seat: { provider: 'codex' } }]);
    expect(payloadWithSeat.assignments).toContainEqual({ chatId: 12, roleId: 'playtester' });
  });

  it('never reports failed or skipped-only outcomes as fully succeeded', () => {
    const partial = summarizeApplied({
      runId: 'run-1',
      made: [],
      lead: null,
      status: fakeStatus({ state: 'current', mode: 'studio', version: 1 }),
      outcomes: [
        { id: 'engine', label: 'Engine', result: 'done', note: null },
        { id: 'testing', label: 'Testing', result: 'skipped', note: 'Not supported on this PC' },
      ],
    });
    expect(partial.allDone).toBe(false);
    expect(partial.done).toBe(1);
    expect(partial.skipped).toBe(1);
    expect(partial.headline).toContain('partial');

    const failed = summarizeOutcomes([{ id: 'engine', label: 'Engine', result: 'failed', note: 'Disk read-only' }]);
    expect(failed.allDone).toBe(false);
    expect(failed.headline).toContain('failed');

    const clean = summarizeOutcomes([
      { id: 'engine', label: 'Engine', result: 'done', note: null },
      { id: 'docs:vision', label: 'Vision', result: 'done', note: 'docs/game/vision.md' },
    ]);
    expect(clean.allDone).toBe(true);
    expect(clean.headline).toBe('Applied 2 changes');
  });

  it('cancels debounced preview timer on mode switch, marks pending across the debounce gap, and requires matching inputs', async () => {
    vi.useFakeTimers();
    try {
      const pendingStates: boolean[] = [];
      const seenResults: string[] = [];
      const dispatched: { mode: 'quick' | 'studio' | 'studio_pro'; tag: string }[] = [];
      const coord = new PreviewCoordinator<{ mode: 'quick' | 'studio' | 'studio_pro'; tag: string }, string>(
        async (input) => {
          dispatched.push(input);
          return `${input.mode}:${input.tag}`;
        },
        {
          onPendingChange: (p) => pendingStates.push(p),
          onResult: (r) => seenResults.push(r),
          onError: () => undefined,
        },
        180,
      );

      // 1. User changes a chat role under 'studio' -> schedules 180ms debounce and marks pending immediately.
      coord.schedule({ mode: 'studio', tag: 'role-change' });
      expect(coord.isPending()).toBe(true);
      expect(dispatched).toHaveLength(0);

      // 2. Within 180ms (at 100ms), user switches mode to 'studio_pro' -> direct runNow cancels old timer!
      await vi.advanceTimersByTimeAsync(100);
      await coord.runNow({ mode: 'studio_pro', tag: 'mode-switch' });
      expect(coord.isPending()).toBe(false);
      expect(dispatched).toEqual([{ mode: 'studio_pro', tag: 'mode-switch' }]);
      expect(seenResults).toEqual(['studio_pro:mode-switch']);

      // 3. Advancing well past the old 180ms timer NEVER fires the old 'studio' request.
      await vi.advanceTimersByTimeAsync(500);
      expect(dispatched).toEqual([{ mode: 'studio_pro', tag: 'mode-switch' }]);
      expect(seenResults).toEqual(['studio_pro:mode-switch']);

      // 4. An in-flight preview is invalidated immediately when a new schedule() starts.
      let resolveStale!: (v: string) => void;
      const staleCoord = new PreviewCoordinator<{ mode: 'quick' | 'studio'; tag: string }, string>(
        (input) =>
          input.tag === 'slow'
            ? new Promise<string>((r) => {
                resolveStale = r;
              })
            : Promise.resolve(`${input.mode}:${input.tag}`),
        {
          onPendingChange: () => undefined,
          onResult: (r) => seenResults.push(r),
          onError: () => undefined,
        },
        180,
      );
      const slowPromise = staleCoord.runNow({ mode: 'studio', tag: 'slow' });
      staleCoord.schedule({ mode: 'quick', tag: 'newer' });
      expect(staleCoord.isPending()).toBe(true);
      resolveStale('studio:slow');
      await slowPromise;
      // Stale result was discarded while newer debounced schedule is still pending.
      expect(seenResults).toEqual(['studio_pro:mode-switch']);
      expect(staleCoord.isPending()).toBe(true);
      await vi.advanceTimersByTimeAsync(180);
      expect(seenResults).toEqual(['studio_pro:mode-switch', 'quick:newer']);
      expect(staleCoord.isPending()).toBe(false);

      // 5. previewInputsKey detects mode, assignment, and seat drift accurately.
      const k1 = previewInputsKey('studio', { 10: 'gameplay' }, {});
      const k2 = previewInputsKey('studio_pro', { 10: 'gameplay' }, {});
      const k3 = previewInputsKey('studio', { 10: 'world' }, {});
      const k4 = previewInputsKey('studio', { 10: 'gameplay' }, { reviewer: { provider: 'codex' } });
      expect(k1).not.toBe(k2);
      expect(k1).not.toBe(k3);
      expect(k1).not.toBe(k4);
      expect(pendingStates[0]).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('persists bulk Clear (including create specialists) and Select all (excluding create) across Refresh preview', () => {
    const preview = fakePreview();
    const seats: Record<string, StudioSeat> = { reviewer: { provider: 'codex' } };
    const touched = new Map<string, boolean>();

    // Start with default selections + user explicitly checks a create specialist.
    let selected = initialSelectedIds(preview, seats);
    selected.add('create:reviewer');
    touched.set('create:reviewer', true);
    expect(selected.has('create:reviewer')).toBe(true);
    expect(selected.has('engine')).toBe(true);

    // Click Clear -> clears everything AND records false in touchedTicks for every row including create:reviewer.
    selected = applyBulkSelection(preview.changes, selected, touched, 'clear');
    expect(selected.size).toBe(0);
    expect(touched.get('create:reviewer')).toBe(false);
    expect(touched.get('engine')).toBe(false);
    expect(touched.get('docs:vision')).toBe(false);

    // Refresh preview (both preserveSelection=true and false) -> neither create:reviewer nor defaults reselect!
    const afterRefreshPreserve = reconcileSelectionOnPreview(preview, selected, touched, seats, true);
    expect(afterRefreshPreserve.size).toBe(0);
    const afterModeRefresh = reconcileSelectionOnPreview(preview, selected, touched, seats, false);
    expect(afterModeRefresh.size).toBe(0);

    // Click Select all -> selects all supported non-create rows and keeps create:reviewer excluded!
    selected = applyBulkSelection(preview.changes, afterRefreshPreserve, touched, 'select_all');
    expect(selected.has('engine')).toBe(true);
    expect(selected.has('docs:vision')).toBe(true);
    expect(selected.has('knowledge:universal')).toBe(true);
    expect(selected.has('testing')).toBe(false);
    expect(selected.has('create:reviewer')).toBe(false);

    // Refresh preview again -> Select all choices persist and create:reviewer stays excluded!
    const afterSelectAllRefresh = reconcileSelectionOnPreview(preview, selected, touched, seats, true);
    expect([...afterSelectAllRefresh].sort()).toEqual(['docs:vision', 'engine', 'knowledge:universal']);
  });

  it('sends identical selected create seats to Preview and Apply, keeping unticked convenience picks local', () => {
    const preview = fakePreview();
    // User picked Codex for reviewer, ticked it, then unticked it (or clicked Clear):
    // convenience seat map still remembers { reviewer: codex }.
    const convenienceSeats: Record<string, StudioSeat> = { reviewer: { provider: 'codex' } };

    // 1. When reviewer IS ticked, both selectedCreateSeats (for preview) and buildApplyPayload include reviewer.
    const withReviewerSelected = new Set(['engine', 'create:reviewer', 'knowledge:universal']);
    const previewSeatsWhenTicked = selectedCreateSeats(preview.changes, withReviewerSelected, convenienceSeats);
    const applyWhenTicked = buildApplyPayload(
      preview,
      'req-ticked',
      withReviewerSelected,
      initialChatAssignments(preview),
      previewSeatsWhenTicked,
    );
    expect(previewSeatsWhenTicked).toEqual({ reviewer: { provider: 'codex' } });
    expect(applyWhenTicked.create).toEqual([{ roleId: 'reviewer', seat: { provider: 'codex' } }]);

    // 2. When reviewer is unticked (or cleared), convenienceSeats still has reviewer,
    //    but selectedCreateSeats (sent to preview) and buildApplyPayload BOTH omit reviewer!
    const afterUntick = new Set(['engine', 'knowledge:universal']);
    const previewSeatsAfterUntick = selectedCreateSeats(preview.changes, afterUntick, convenienceSeats);
    const applyAfterUntick = buildApplyPayload(
      preview,
      'req-unticked',
      afterUntick,
      initialChatAssignments(preview),
      previewSeatsAfterUntick,
    );
    expect(previewSeatsAfterUntick).toEqual({});
    expect(applyAfterUntick.create).toBeUndefined();
    expect(convenienceSeats.reviewer).toEqual({ provider: 'codex' });
    // Preview input key changes immediately so stale preview containing knowledge:role:reviewer cannot be applied.
    expect(previewInputsKey('studio', {}, previewSeatsWhenTicked)).not.toBe(
      previewInputsKey('studio', {}, previewSeatsAfterUntick),
    );
  });

  it('formats cut runs as Stopped halfway and treats rollback skipped items as kept without error', () => {
    expect(runStateLabel('cut')).toBe('Stopped halfway');
    expect(runStateLabel('applied')).toBe('Applied');
    expect(runStateLabel('undone')).toBe('Undone');

    const rb = summarizeRollback([
      { id: 'engine', label: 'Engine profile', result: 'done', note: 'Restored to General' },
      { id: 'docs:vision', label: 'Vision note', result: 'skipped', note: 'Edited since run; kept' },
    ]);
    expect(rb.allDone).toBe(true);
    expect(rb.failed).toBe(0);
    expect(rb.headline).toContain('Restored 1 change');
    expect(rb.headline).toContain('kept because it changed since');
  });
});

describe('Game Studio runtime client fail-closed behavior and dialog markup', () => {
  it('fails honestly when backend IPC bridge is not connected rather than faking success', async () => {
    expect(defaultGameStudioClient.isAvailable()).toBe(false);
    expect(await defaultGameStudioClient.statuses()).toEqual([]);
    expect(await defaultGameStudioClient.history(1)).toEqual([]);
    await expect(defaultGameStudioClient.preview({ projectId: 1, mode: 'studio' })).rejects.toThrow(
      /not connected in this build/i,
    );
    await expect(defaultGameStudioClient.apply({ projectId: 1, requestId: 'r1', changes: [] })).rejects.toThrow(
      /not connected in this build/i,
    );
    await expect(defaultGameStudioClient.rollback({ projectId: 1, runId: 'run-1', dry: true })).rejects.toThrow(
      /not connected in this build/i,
    );
  });

  it('forwards calls cleanly when a mocked window.switchboard.gameStudio bridge is present', async () => {
    const prevWin = (globalThis as { window?: unknown }).window;
    const called: string[] = [];
    (globalThis as { window?: unknown }).window = {
      switchboard: {
        gameStudio: {
          statuses: async () => {
            called.push('statuses');
            return { ok: true, data: [fakeStatus()] };
          },
          status: async ({ projectId }: { projectId: number }) => {
            called.push(`status:${projectId}`);
            return { ok: true, data: fakeStatus({ projectId }) };
          },
          preview: async ({ projectId, mode }: { projectId: number; mode?: string }) => {
            called.push(`preview:${projectId}:${mode}`);
            return { ok: true, data: fakePreview() };
          },
          apply: async ({ requestId }: { requestId: string }) => {
            called.push(`apply:${requestId}`);
            return {
              ok: true,
              data: { runId: 'run-9', outcomes: [], made: [], lead: null, status: fakeStatus({ state: 'current' }) },
            };
          },
          history: async () => ({ ok: true, data: [] }),
          rollback: async ({ runId, dry }: { runId: string; dry: boolean }) => {
            called.push(`rollback:${runId}:${dry}`);
            return { ok: true, data: { runId, dry, outcomes: [], status: fakeStatus() } };
          },
          later: async ({ projectId }: { projectId: number }) => {
            called.push(`later:${projectId}`);
            return { ok: true, data: fakeStatus({ projectId, state: 'current' }) };
          },
          onChanged: () => () => undefined,
        },
      },
    };
    try {
      expect(defaultGameStudioClient.isAvailable()).toBe(true);
      expect((await defaultGameStudioClient.statuses())[0]?.projectId).toBe(101);
      expect((await defaultGameStudioClient.preview({ projectId: 101, mode: 'studio' })).mode).toBe('studio');
      expect((await defaultGameStudioClient.apply({ projectId: 101, requestId: 'req-9', changes: [] })).runId).toBe(
        'run-9',
      );
      expect((await defaultGameStudioClient.rollback({ projectId: 101, runId: 'run-9', dry: true })).dry).toBe(true);
      expect((await defaultGameStudioClient.later(101)).state).toBe('current');
      expect(called).toEqual(['statuses', 'preview:101:studio', 'apply:req-9', 'rollback:run-9:true', 'later:101']);
    } finally {
      if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = prevWin;
    }
  });

  it('opens upgrades on Review & apply, setups on Step 1, and builds concise step and bucket summaries', () => {
    expect(SETUP_STEPS.map((s) => s.id)).toEqual(['workspace', 'team', 'review']);
    expect(initialSetupStep(fakeStatus({ state: 'ready' }))).toBe('workspace');
    expect(initialSetupStep(fakeStatus({ state: 'upgrade' }))).toBe('review');
    expect(initialSetupStep(fakeStatus({ state: 'upgrade' }), ['web'])).toBe('workspace');

    const subs = stepSubtitles({
      workspaces: ['desktop', 'backend'],
      mode: 'studio',
      chatCount: 3,
      mappedCount: 2,
      createCount: 1,
      selectedCount: 4,
      loading: false,
      hasPreview: true,
    });
    expect(subs.workspace).toBe('Desktop software + Backend · Studio');
    expect(subs.team).toBe('2 of 3 mapped, +1 new');
    expect(subs.review).toBe('4 changes ready');

    const preview = fakePreview();
    const buckets = partitionPreviewBuckets(preview.changes);
    const summaries = summarizeReviewBuckets(buckets, new Set(['engine', 'docs:vision', 'knowledge:universal']));
    expect(summaries.map((s) => s.id)).toEqual(['setup', 'knowledge']);
    expect(summaries[0]).toMatchObject({ selectedCount: 2, totalCount: 2 });
    expect(summaries[1]).toMatchObject({
      selectedCount: 1,
      totalCount: 1,
      note: 'Versioned separately from project migrations',
    });
  });

  it('renders 3-step GameStudioDialog cleanly for setup (Step 1) and upgrade (Step 3) using mocked data', async () => {
    const prevWin = (globalThis as { window?: unknown }).window;
    const prevCss = (globalThis as { CSS?: unknown }).CSS;
    (globalThis as { CSS?: unknown }).CSS = { supports: () => false };
    (globalThis as { window?: unknown }).window = {
      switchboard: {
        providers: { list: async () => ({ ok: true, data: [] }) },
        profiles: { list: async () => ({ ok: true, data: { edition: 'public', profiles: [], crews: [] } }) },
        chats: { onEvent: () => () => undefined },
      },
    };
    try {
      const [{ GameStudioDialog }, { ProfilesProvider }] = await Promise.all([
        import('../../src/gameStudio/GameStudioDialog'),
        import('../../src/public-ui/profilesStore'),
      ]);
      const mockProject: Project = {
        id: 101,
        name: 'Demo Harbor Game',
        path: 'C:\\demo\\harbor-game',
        createdAt: '2026-12-28T00:00:00Z',
        folderId: null,
        ord: 0,
      };
      const mockClient: GameStudioClient = {
        isAvailable: () => true,
        statuses: async () => [fakeStatus()],
        status: async () => fakeStatus(),
        preview: async () => fakePreview(),
        apply: async () => ({
          runId: 'run-1',
          outcomes: [],
          made: [],
          lead: null,
          status: fakeStatus({ state: 'current' }),
        }),
        history: async () => [],
        rollback: async () => ({ runId: 'run-1', dry: true, outcomes: [], status: fakeStatus() }),
        later: async () => fakeStatus({ state: 'current' }),
        onChanged: () => () => undefined,
      };

      const setupHtml = renderToStaticMarkup(
        createElement(
          ProfilesProvider,
          null,
          createElement(GameStudioDialog, {
            project: mockProject,
            initialStatus: fakeStatus(),
            client: mockClient,
            onClose: () => undefined,
          }),
        ),
      );

      expect(setupHtml).toContain('data-testid="game-studio-dialog"');
      expect(setupHtml).toContain('aria-labelledby="gs-title"');
      expect(setupHtml).toContain('data-testid="gs-stepper"');
      expect(setupHtml).toContain('data-testid="gs-step-workspace"');
      expect(setupHtml).toContain('data-testid="gs-workspaces-section"');
      expect(setupHtml).toContain('data-testid="gs-ws-desktop"');
      expect(setupHtml).toContain('data-testid="gs-ws-web"');
      expect(setupHtml).toContain('data-testid="gs-ws-mobile-game"');
      expect(setupHtml).toContain('data-testid="gs-ws-ai"');
      expect(setupHtml).toContain('role="radiogroup"');
      expect(setupHtml).toContain('data-testid="gs-mode-quick"');
      expect(setupHtml).toContain('data-testid="gs-mode-studio"');
      expect(setupHtml).toContain('data-testid="gs-mode-studio_pro"');
      expect(setupHtml).toContain('data-testid="gs-step-next"');
      expect(setupHtml).toContain('Continue to team');
      expect(setupHtml).toContain('Set up this project: Demo Harbor Game');

      const upgradeHtml = renderToStaticMarkup(
        createElement(
          ProfilesProvider,
          null,
          createElement(GameStudioDialog, {
            project: mockProject,
            initialStatus: fakeStatus({ state: 'upgrade', version: 1, latestVersion: 2 }),
            client: mockClient,
            onClose: () => undefined,
          }),
        ),
      );

      expect(upgradeHtml).toContain('Update the setup: Demo Harbor Game');
      expect(upgradeHtml).toContain('data-testid="gs-step-review"');
      expect(upgradeHtml).toContain('data-testid="gs-apply"');
      expect(upgradeHtml).toContain('data-testid="gs-step-back"');
    } finally {
      if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = prevWin;
      if (prevCss === undefined) delete (globalThis as { CSS?: unknown }).CSS;
      else (globalThis as { CSS?: unknown }).CSS = prevCss;
    }
  });
});
