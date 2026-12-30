import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TeamStore } from '../../electron/chat/teams';
import { detectGame } from '../../electron/games/detect';
import { GameStudio, type StudioCatalog, type StudioDeps } from '../../electron/games/studio';
import { STUDIO_PACKS, type StudioPack } from '../../electron/games/studio-packs';
import {
  VR_PACK_IDS,
  VR_SOURCES,
  VR_STUDIO_PACKS,
  VR_TOPICS,
  detectVrProject,
  formatVrReference,
  vrPackSources,
  vrPackTopics,
} from '../../electron/games/studio-vr';
import {
  STUDIO_RELEASES,
  STUDIO_ROLES,
  STUDIO_VERSION,
  type StudioChoices,
  type StudioPreview,
} from '../../electron/shared/game-studio';
import { GAME_SKILLS } from '../../electron/skills/games';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';

let base: string;
let dir: string;
let db: DatabaseSync;
let store: Store;
let teams: TeamStore;
let projectId: number;
let auto: Set<number>;
let told: { chatId: number; text: string }[];
let catalog: StudioCatalog;
let deps: StudioDeps;
let studio: GameStudio;

const put = (rel: string, text: string) => {
  mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  writeFileSync(path.join(dir, rel), text);
};
const read = (rel: string) => readFileSync(path.join(dir, rel), 'utf8');

const updated = (next: StudioCatalog) => {
  catalog = next;
  studio = new GameStudio({ ...deps, catalog });
};

const withPackOverride = (id: string, patch: Partial<StudioPack>): StudioCatalog => ({
  ...catalog,
  packs: catalog.packs.map((p) => (p.id === id ? { ...p, ...patch } : p)),
});

const selected = (p: StudioPreview) => p.changes.filter((c) => c.selected);
const applyChanges = (p: StudioPreview, choices: StudioChoices = {}, changes = selected(p), requestId = randomUUID()) =>
  studio.apply({
    projectId,
    requestId,
    mode: p.mode,
    ...choices,
    changes: changes.map(({ id, stamp }) => ({ id, stamp })),
  });

beforeEach(() => {
  base = mkdtempSync(path.join(os.tmpdir(), 'np-studio-vr-'));
  dir = path.join(base, 'BenchVR');
  put('BenchVR.uproject', JSON.stringify({ EngineAssociation: '5.9', Modules: [], TargetPlatforms: ['Android'] }));
  put('README.md', '# BenchVR\n');
  db = openDatabase(path.join(base, 'test.db'));
  store = new Store(db);
  teams = new TeamStore(db);
  projectId = store.addProject(dir, 'BenchVR').id;
  auto = new Set();
  told = [];
  catalog = { version: STUDIO_VERSION, releases: STUDIO_RELEASES, roles: STUDIO_ROLES, packs: STUDIO_PACKS };
  deps = {
    db,
    store,
    game: detectGame,
    installed: () => Promise.resolve(true),
    auto: (id) => auto.has(id),
    setAuto: (id, on) => void (on ? auto.add(id) : auto.delete(id)),
    working: () => [],
    leaveOut: () => false,
    notAProject: () => false,
    setRole: (id, role) => void store.setChatTeamRole(id, role),
    tellChat: (chatId, text) => void told.push({ chatId, text }),
    makeChat: (id, title, seat, teamRole) => Promise.resolve(store.createChat(id, title, seat.provider, { teamRole })),
    builds: (p) => p === 'claude' || p === 'codex' || p === 'gemini',
    maxBuilders: 8,
    teams: {
      list: () => teams.all(),
      make: (id, leadChatId, builders) => {
        const t = teams.create({
          projectId: id,
          folderId: null,
          leadChatId,
          builders: builders.map((b) => b.chatId),
          ideas: true,
          planFirst: true,
        });
        for (const b of builders) teams.setJob(t.id, b.chatId, b.name, b.about);
        return t.id;
      },
      add: (id, b) => {
        teams.addBuilder(id, b.chatId);
        teams.setJob(id, b.chatId, b.name, b.about);
      },
      joined: () => undefined,
      remove: (id, chatId) => teams.removeBuilder(id, chatId),
      end: (id) => teams.end(id),
    },
    archiveChat: (id) => store.archiveChat(id),
    inUse: () => false,
    denied: () => false,
    changed: () => undefined,
    log: () => undefined,
  };
  studio = new GameStudio({ ...deps, catalog });
});

afterEach(() => {
  db.close();
  rmSync(base, { recursive: true, force: true });
});

describe('VR guidance catalog, official sources and skill reuse', () => {
  it('registers opt-in VR packs with official OpenXR, Epic and Meta sources, version limits and lean prompt size', () => {
    const packMap = new Map(STUDIO_PACKS.map((p) => [p.id, p]));
    expect(GAME_SKILLS.some((s) => s.name === 'vr-interactions')).toBe(true);
    expect(GAME_SKILLS.some((s) => s.name === 'headset-speed')).toBe(true);

    for (const id of VR_PACK_IDS) {
      const p = packMap.get(id);
      expect(p, id).toBeDefined();
      expect(p!.optIn).toBe(true);
      expect(p!.workspace).toBe('vr');
      expect(p!.version).toBeGreaterThan(0);
      expect(p!.body.length).toBeGreaterThan(100);
      expect(p!.body.length).toBeLessThan(500);
      expect(vrPackSources(id).length).toBeGreaterThan(0);
      expect(vrPackTopics(id).length).toBeGreaterThan(0);
    }

    // Verified official publishers and HTTPS URLs with explicit version limits.
    const publishers = new Set(VR_SOURCES.map((s) => s.publisher));
    expect(publishers).toEqual(new Set(['OpenXR', 'Epic', 'Meta']));
    for (const src of VR_SOURCES) {
      expect(src.url).toMatch(/^https:\/\/(registry\.khronos\.org|dev\.epicgames\.com|developers\.meta\.com)\//);
      expect(src.versionLimit.length).toBeGreaterThan(20);
    }

    // Required VR topics and vr-interactions reuse.
    const allBodies = VR_STUDIO_PACKS.map((p) => p.body).join('\n');
    expect(allBodies).toContain('xrLocateViews');
    expect(allBodies).toContain('comfort vignettes');
    expect(allBodies).toContain('XrCompositionLayerQuad');
    expect(allBodies).toContain('UStereoLayerComponent');
    expect(allBodies).toContain('13.9 ms');
    expect(allBodies).toContain('11.1 ms');
    expect(allBodies).toContain('thermal');
    expect(allBodies).toContain('translucent overdraw');
    expect(allBodies).toContain('hysteresis');
    expect(allBodies).toContain('/input/grip/pose');
    expect(allBodies).toContain('/input/aim/pose');
    expect(allBodies).toContain('xrApplyHapticFeedback');
    expect(allBodies).toContain('holsters');
    expect(allBodies).toContain('vr-interactions');
    expect(allBodies).toContain('headset-speed');
    expect(allBodies).toContain('real headset');

    expect(VR_TOPICS.map((t) => t.id)).toEqual(
      expect.arrayContaining([
        'tracked-hmd-pose',
        'comfort-vignette',
        'stereo-overlays',
        'standalone-budgets',
        'translucent-overdraw',
        'grip-hysteresis',
        'controller-pitch',
        'haptics',
        'holsters',
        'manual-hardware-checks',
      ]),
    );
    expect(packMap.get('role:xr')?.body).toContain('vr-interactions');
    expect(formatVrReference(['vr:controls'])).toContain(
      'https://registry.khronos.org/OpenXR/specs/1.1/html/xrspec.html',
    );
    expect(formatVrReference([])).toBe('');
  });

  it('detects Unreal, Unity, Godot and web VR metadata safely while ignoring disabled plugins and denied paths', () => {
    // Plain Unreal project without XR plugins -> not VR.
    expect(detectVrProject(dir, detectGame(dir))).toEqual([]);

    // Disabled OpenXR plugin -> still not VR.
    put(
      'BenchVR.uproject',
      JSON.stringify({ EngineAssociation: '5.9', Plugins: [{ Name: 'OpenXR', Enabled: false }] }),
    );
    expect(detectVrProject(dir, detectGame(dir))).toEqual([]);

    // Enabled OpenXR plugin -> detected unless denied.
    put('BenchVR.uproject', JSON.stringify({ EngineAssociation: '5.9', Plugins: [{ Name: 'OpenXR', Enabled: true }] }));
    expect(detectVrProject(dir, detectGame(dir))).toEqual([
      { signal: 'Unreal plugin OpenXR', file: 'BenchVR.uproject' },
    ]);
    expect(detectVrProject(dir, detectGame(dir), () => true)).toEqual([]);

    // Unity OpenXR manifest in separate folder; respects denied Packages directory.
    const unityDir = mkdtempSync(path.join(base, 'unity-vr-'));
    mkdirSync(path.join(unityDir, 'Packages'), { recursive: true });
    writeFileSync(
      path.join(unityDir, 'Packages/manifest.json'),
      JSON.stringify({ dependencies: { 'com.unity.xr.openxr': '1.10.0' } }),
    );
    expect(detectVrProject(unityDir, null)).toEqual([
      { signal: 'Unity package com.unity.xr.openxr', file: 'Packages/manifest.json' },
    ]);
    expect(detectVrProject(unityDir, null, (abs) => path.basename(abs) === 'Packages')).toEqual([]);

    // Godot 4 project.godot serialization: [xr] section with openxr/enabled=true.
    const godotDir = mkdtempSync(path.join(base, 'godot-vr-'));
    writeFileSync(
      path.join(godotDir, 'project.godot'),
      '; Engine configuration file.\n\n[application]\nconfig/name="Demo"\n\n[xr]\nopenxr/enabled=true\nshaders/enabled=true\n\n[rendering]\nrenderer/rendering_method="mobile"\n',
    );
    expect(detectVrProject(godotDir, null)).toEqual([{ signal: 'Godot OpenXR enabled', file: 'project.godot' }]);

    // Godot false, commented out, wrong section, or key after [xr] ended -> not detected.
    writeFileSync(path.join(godotDir, 'project.godot'), '[xr]\nopenxr/enabled=false\n');
    expect(detectVrProject(godotDir, null)).toEqual([]);

    writeFileSync(path.join(godotDir, 'project.godot'), '[xr]\n; openxr/enabled=true\n# openxr/enabled=true\n');
    expect(detectVrProject(godotDir, null)).toEqual([]);

    writeFileSync(path.join(godotDir, 'project.godot'), '[application]\nopenxr/enabled=true\n');
    expect(detectVrProject(godotDir, null)).toEqual([]);

    writeFileSync(
      path.join(godotDir, 'project.godot'),
      '[xr]\nshaders/enabled=true\n\n[rendering]\nopenxr/enabled=true\n',
    );
    expect(detectVrProject(godotDir, null)).toEqual([]);
  });

  it('refuses a linked Unity Packages directory when scanning for VR manifests', () => {
    const outside = mkdtempSync(path.join(base, 'outside-packages-'));
    writeFileSync(
      path.join(outside, 'manifest.json'),
      JSON.stringify({ dependencies: { 'com.unity.xr.openxr': '1.10.0' } }),
    );
    const linkedUnity = mkdtempSync(path.join(base, 'unity-linked-'));
    symlinkSync(outside, path.join(linkedUnity, 'Packages'), process.platform === 'win32' ? 'junction' : 'dir');
    expect(detectVrProject(linkedUnity, null)).toEqual([]);
  });
});

describe('opt-in VR packs, retrieval, independent upgrades and rollback', () => {
  it('offers VR packs unticked by default and installs nothing until explicitly opted in', async () => {
    const lead = store.createChat(projectId, 'Lead', 'claude').id;
    const choices: StudioChoices = {
      workspaces: ['vr'],
      assignments: [{ chatId: lead, roleId: 'studio-lead' }],
    };
    const p = await studio.preview(projectId, choices);
    for (const id of VR_PACK_IDS) {
      expect(p.changes.find((c) => c.id === `knowledge:${id}`)).toMatchObject({
        kind: 'knowledge',
        supported: true,
        selected: false,
      });
    }

    // Apply default selection without opting into VR packs.
    const done = await applyChanges(p, choices);
    expect(done.status.state).toBe('current');
    expect(studio.knowledgeFor(lead).map((k) => k.id)).not.toEqual(expect.arrayContaining([...VR_PACK_IDS]));
    expect(studio.knowledgeDetail(projectId, 'vr:controls')).toBeNull();
    expect(studio.note(lead)).not.toContain('xrLocateViews');
    expect(studio.note(lead)).not.toContain('xrApplyHapticFeedback');

    // A later version of a declined opt-in pack does not nag, while preview still lets the user opt in.
    updated(withPackOverride('vr:controls', { version: 2, news: 'Refined grip tuning.' }));
    expect(studio.status(projectId).state).toBe('current');
    const laterPreview = await studio.preview(projectId);
    expect(laterPreview.changes.find((c) => c.id === 'knowledge:vr:controls')).toMatchObject({
      selected: false,
      from: null,
      to: 'Version 2',
    });
  });

  it('retrieves opted-in VR guidance and sources only for matching roles without adding cost to unrelated roles', async () => {
    const gameplay = store.createChat(projectId, 'Combat & Hands', 'claude').id;
    const perf = store.createChat(projectId, 'Quest Profiler', 'codex').id;
    const audio = store.createChat(projectId, 'Sound Mix', 'gemini').id;
    const choices: StudioChoices = {
      workspaces: ['vr'],
      assignments: [
        { chatId: gameplay, roleId: 'gameplay' },
        { chatId: perf, roleId: 'performance' },
        { chatId: audio, roleId: 'audio' },
      ],
    };
    const p = await studio.preview(projectId, choices);
    const chosen = [
      ...selected(p),
      ...p.changes.filter((c) => c.id === 'knowledge:vr:controls' || c.id === 'knowledge:vr:standalone-perf'),
    ];
    await applyChanges(p, choices, chosen);

    // Gameplay gets vr:controls (reusing vr-interactions), not standalone perf.
    expect(studio.knowledgeFor(gameplay).map((k) => k.id)).toContain('vr:controls');
    expect(studio.knowledgeFor(gameplay).map((k) => k.id)).not.toContain('vr:standalone-perf');
    expect(studio.note(gameplay)).toContain('vr-interactions');
    expect(studio.note(gameplay)).toContain('hysteresis');
    expect(studio.note(gameplay)).not.toContain('translucent overdraw');

    // Performance gets vr:standalone-perf, not controller holsters.
    expect(studio.knowledgeFor(perf).map((k) => k.id)).toContain('vr:standalone-perf');
    expect(studio.knowledgeFor(perf).map((k) => k.id)).not.toContain('vr:controls');
    expect(studio.note(perf)).toContain('translucent overdraw');
    expect(studio.note(perf)).toContain('4x MSAA');
    expect(studio.note(perf)).not.toContain('xrApplyHapticFeedback');

    // Audio chat inside the same VR project pays zero VR prompt cost.
    expect(studio.knowledgeFor(audio).map((k) => k.id)).not.toContain('vr:controls');
    expect(studio.knowledgeFor(audio).map((k) => k.id)).not.toContain('vr:standalone-perf');
    expect(studio.note(audio)).not.toContain('vr-interactions');
    expect(studio.note(audio)).not.toContain('translucent overdraw');

    // On-demand retrieval returns official sources + version limits only for opted-in packs.
    const controlsDetail = studio.knowledgeDetail(projectId, 'vr:controls');
    expect(controlsDetail).not.toBeNull();
    expect(controlsDetail!.version).toBe(1);
    expect(controlsDetail!.sources.some((s) => s.publisher === 'OpenXR' && s.url.includes('khronos.org'))).toBe(true);
    expect(controlsDetail!.topics.map((t) => t.id)).toEqual(
      expect.arrayContaining(['grip-hysteresis', 'controller-pitch', 'haptics', 'holsters']),
    );
    expect(studio.knowledgeDetail(projectId, 'vr:comfort-stereo')).toBeNull();
  });

  it('upgrades existing VR projects and existing chats independently while preserving custom guidance and supporting clean rollback', async () => {
    // Existing Unreal VR project initially set up before VR packs existed (workspaces: ['game']).
    put('BenchVR.uproject', JSON.stringify({ EngineAssociation: '5.9', Plugins: [{ Name: 'OpenXR', Enabled: true }] }));
    const gameplay = store.createChat(projectId, 'VR Hands', 'claude').id;
    const customPrompt = 'Keep Index grip thresholds in HAND_NUMBERS.txt and never move the HMD camera.';
    store.setChatTeamRole(gameplay, { name: 'VR Hands Owner', instruction: customPrompt });

    const initialChoices: StudioChoices = {
      workspaces: ['game'],
      assignments: [{ chatId: gameplay, roleId: 'gameplay' }],
    };
    const initialPreview = await studio.preview(projectId, initialChoices);
    // Opt-in VR packs are offered for existing Unreal OpenXR project, unticked by default.
    expect(initialPreview.changes.find((c) => c.id === 'knowledge:vr:controls')).toMatchObject({ selected: false });
    await applyChanges(initialPreview, initialChoices);
    put('docs/game/decisions.md', '# Decisions\n\nCustom user VR notes stay.\n');

    // Simulate a project that existed before VR packs were ever seen.
    const savedRow = db.prepare('SELECT seen FROM game_studios WHERE project_id = ?').get(projectId) as {
      seen: string;
    };
    const seenWithoutVr = Object.fromEntries(
      Object.entries(JSON.parse(savedRow.seen) as Record<string, number>).filter(([k]) => !k.startsWith('vr:')),
    );
    db.prepare('UPDATE game_studios SET seen = ? WHERE project_id = ?').run(JSON.stringify(seenWithoutVr), projectId);
    expect(studio.status(projectId).state).toBe('upgrade');
    expect(studio.status(projectId).news.some((n) => n.includes('VR grips, pitch, haptics and holsters'))).toBe(true);

    // Step 1: Opt into vr:controls on the existing chat.
    told = [];
    const optInPreview = await studio.preview(projectId);
    const optInChange = optInPreview.changes.find((c) => c.id === 'knowledge:vr:controls')!;
    expect(optInChange.selected).toBe(false);
    const optInRun = await applyChanges(optInPreview, {}, [optInChange]);
    expect(optInRun.outcomes).toMatchObject([{ id: 'knowledge:vr:controls', result: 'done' }]);
    expect(studio.note(gameplay)).toContain('xrApplyHapticFeedback');
    expect(told.map((t) => t.chatId)).toEqual([gameplay]);
    expect(told[0]!.text).toContain('The role you have already stays too.');
    // Custom chat role instructions and custom project docs stay untouched.
    expect(store.getChat(gameplay).teamRolePrompt).toBe(customPrompt);
    expect(read('docs/game/decisions.md')).toContain('Custom user VR notes stay.');

    // Step 2: Independent v1 -> v2 upgrade of vr:controls notifies only adopted chats and defaults to selected.
    const v2Body =
      'Reuse vr-interactions. Enforce grip hysteresis with finger-curl fallback, separate /input/grip/pose and /input/aim/pose pitch, send bounded xrApplyHapticFeedback pulses, anchor holsters to HMD yaw and re-verify on Quest 3 and Index hardware.';
    updated(withPackOverride('vr:controls', { version: 2, news: 'Added Quest 3 and Index re-check.', body: v2Body }));
    expect(studio.status(projectId)).toMatchObject({
      state: 'upgrade',
      news: ['VR grips, pitch, haptics and holsters: Added Quest 3 and Index re-check.'],
    });
    const upPreview = await studio.preview(projectId);
    const upChange = upPreview.changes.find((c) => c.id === 'knowledge:vr:controls')!;
    expect(upChange).toMatchObject({ from: 'Version 1', to: 'Version 2', selected: true });
    told = [];
    const upRun = await applyChanges(upPreview, {}, [upChange]);
    expect(studio.knowledgeText(projectId, 'vr:controls')).toBe(v2Body);
    expect(studio.note(gameplay)).toContain('re-verify on Quest 3 and Index hardware');
    expect(told.map((t) => t.chatId)).toEqual([gameplay]);
    expect(store.getChat(gameplay).teamRolePrompt).toBe(customPrompt);

    // Step 3: Dry-run rollback touches nothing; real rollback restores v1 and notifies existing chat.
    told = [];
    await studio.rollback(projectId, upRun.runId!, true);
    expect(told).toEqual([]);
    expect(studio.knowledgeText(projectId, 'vr:controls')).toBe(v2Body);

    await studio.rollback(projectId, upRun.runId!, false);
    expect(studio.knowledgeText(projectId, 'vr:controls')).toContain('Separate grip squeeze and release thresholds');
    expect(studio.knowledgeText(projectId, 'vr:controls')).not.toContain('re-verify on Quest 3 and Index hardware');
    expect(told.map((t) => t.chatId)).toEqual([gameplay]);
    expect(store.getChat(gameplay).teamRolePrompt).toBe(customPrompt);

    // Step 4: Rolling back the initial opt-in run removes vr:controls cleanly while preserving custom guidance.
    await studio.rollback(projectId, optInRun.runId!, false);
    expect(studio.knowledgeDetail(projectId, 'vr:controls')).toBeNull();
    expect(studio.note(gameplay)).not.toContain('xrApplyHapticFeedback');
    expect(store.getChat(gameplay).teamRolePrompt).toBe(customPrompt);
    expect(read('docs/game/decisions.md')).toContain('Custom user VR notes stay.');
  });
});

describe('zero unrelated prompt cost for non-VR projects', () => {
  it('never offers or injects VR guidance in flatscreen games or software projects', async () => {
    // 1) Flatscreen Unreal game (no VR plugins, workspace: ['game']).
    const flatLead = store.createChat(projectId, 'Flat Lead', 'claude').id;
    const flatChoices: StudioChoices = {
      workspaces: ['game'],
      assignments: [{ chatId: flatLead, roleId: 'studio-lead' }],
    };
    const flatPreview = await studio.preview(projectId, flatChoices);
    expect(flatPreview.changes.some((c) => c.id.startsWith('knowledge:vr:'))).toBe(false);
    await applyChanges(flatPreview, flatChoices);
    expect(studio.status(projectId).packs.some((p) => p.id.startsWith('vr:'))).toBe(false);
    const flatNoteWithVrPacks = studio.note(flatLead);

    // Compare byte-for-byte against a catalog with VR packs stripped out -> zero prompt cost.
    const studioNoVr = new GameStudio({
      ...deps,
      catalog: { ...catalog, packs: STUDIO_PACKS.filter((p) => !p.id.startsWith('vr:')) },
    });
    expect(flatNoteWithVrPacks).toBe(studioNoVr.note(flatLead));

    // 2) Web software project (no game engine, no VR packages).
    const webDir = mkdtempSync(path.join(base, 'web-app-'));
    writeFileSync(
      path.join(webDir, 'package.json'),
      JSON.stringify({ name: 'site', dependencies: { react: '19.0.0' } }),
    );
    const webProjectId = store.addProject(webDir, 'Site').id;
    const webChat = store.createChat(webProjectId, 'Web Lead', 'claude').id;
    const webChoices: StudioChoices = {
      workspaces: ['web'],
      assignments: [{ chatId: webChat, roleId: 'studio-lead' }],
    };
    const webPreview = await studio.preview(webProjectId, webChoices);
    expect(webPreview.changes.some((c) => c.id.startsWith('knowledge:vr:'))).toBe(false);
    await studio.apply({
      projectId: webProjectId,
      requestId: randomUUID(),
      mode: webPreview.mode,
      ...webChoices,
      changes: selected(webPreview).map(({ id, stamp }) => ({ id, stamp })),
    });
    expect(studio.note(webChat)).toBe(studioNoVr.note(webChat));
    expect(studio.status(webProjectId).packs.some((p) => p.id.startsWith('vr:'))).toBe(false);
  });

  it('stops injecting opted-in VR guidance if a project switches away from VR workspaces', async () => {
    const lead = store.createChat(projectId, 'Lead', 'claude').id;
    const vrChoices: StudioChoices = { workspaces: ['vr'], assignments: [{ chatId: lead, roleId: 'studio-lead' }] };
    const p = await studio.preview(projectId, vrChoices);
    await applyChanges(p, vrChoices, [...selected(p), p.changes.find((c) => c.id === 'knowledge:vr:controls')!]);
    expect(studio.note(lead)).toContain('xrApplyHapticFeedback');

    // Switch project workspace to desktop (and no VR metadata on disk).
    const deskChoices: StudioChoices = { workspaces: ['desktop'] };
    const switchPreview = await studio.preview(projectId, deskChoices);
    await applyChanges(switchPreview, deskChoices);
    expect(studio.knowledgeFor(lead).some((k) => k.id.startsWith('vr:'))).toBe(false);
    expect(studio.note(lead)).not.toContain('xrApplyHapticFeedback');
  });
});
