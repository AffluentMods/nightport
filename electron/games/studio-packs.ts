// What a studio's specialists know, in parts that each have a version of their own: what holds for every game, what
// holds for one engine, and what one job needs. Making the world builder's part better raises that part's number
// and nothing else: a project gets it without a new setup, and stays on the text it has until I say yes.
// The ids are kept in the database: add new ones, never rename one. A part at version 0 has no text yet and is
// offered to nobody. To publish or change one: put its text in `body`, say in one line what is new, and raise
// `version` by one. No Electron imports.
import { ENGINE_NAMES, type GameEngine } from '../shared/game';
import { STUDIO_ROLES, type StudioRoleId } from '../shared/game-studio';
import type { WorkspaceId } from '../shared/workspace';
import { VR_STUDIO_PACKS, type VrSource } from './studio-vr';

export interface StudioPack {
  id: string;
  title: string;
  /** Only for projects made with this engine; null: for every game. */
  engine: GameEngine | null;
  /** Only for the chats with this job; null: for all of them. */
  role: StudioRoleId | null;
  /** Only for projects matching this workspace (or already opted in); omitted/null: any workspace. */
  workspace?: WorkspaceId | null;
  /** Optional role allowlist for shared domain packs so unrelated roles pay zero prompt cost. */
  roles?: readonly StudioRoleId[];
  /** Opt-in: unticked on initial offer; once adopted, later versions default to ticked. */
  optIn?: boolean;
  /** Official documentation sources and version limits for on-demand retrieval. */
  sources?: readonly VrSource[];
  version: number;
  /** What the newest version brought, one line. */
  news: string;
  body: string;
}

const ENGINES: readonly GameEngine[] = ['unreal', 'unity', 'godot', 'roblox'];

/** The places that are kept free: one for every game, one for each engine, one for each job. */
const RESERVED: readonly StudioPack[] = [
  { id: 'universal', title: 'Project fundamentals', engine: null, role: null, version: 0, news: '', body: '' },
  ...ENGINES.map(
    (e): StudioPack => ({
      id: `engine:${e}`,
      title: ENGINE_NAMES[e],
      engine: e,
      role: null,
      version: 0,
      news: '',
      body: '',
    }),
  ),
  ...STUDIO_ROLES.map(
    (r): StudioPack => ({
      id: `role:${r.id}`,
      title: r.name,
      engine: null,
      role: r.id,
      version: 0,
      news: '',
      body: '',
    }),
  ),
];

// Keep each published body immutable. Bump only its own version when revising it.
type PackId = 'universal' | `engine:${GameEngine}` | `role:${StudioRoleId}`;
const WRITTEN: Record<PackId, [version: number, news: string, body: string]> = {
  'role:developer': [
    1,
    'Compatibility and change scope',
    'Trace one request from input to persisted result. Capture current behavior in a regression test before refactoring. Preserve public interfaces, distinguish validation errors from retryable failures and test upgrades against an old fixture.',
  ],
  'role:desktop': [
    1,
    'Window lifecycle and upgrades',
    'Open with a missing monitor, large text and a busy background task. Preserve unsaved drafts on close. Test upgrade on a disposable copy of an older database and verify counts and settings after restart. Measure blocked UI time during heavy output.',
  ],
  'role:mobile': [
    1,
    'Lifecycle and device coverage',
    'Use a small viewport at 200% text size. Test keyboard overlap, permission refusal, offline edits, suspension during a save and process recreation. Resume must restore the draft without duplicate submissions. Check both target platforms on real devices.',
  ],
  'role:frontend': [
    1,
    'Browser workflows',
    'Verify tab order, focus return, narrow layouts and reduced motion. Delay the first search response so it arrives after the second. Only the latest result should display. Exercise empty, loading and recoverable error states.',
  ],
  'role:backend': [
    1,
    'Contracts and recovery',
    'Define inputs, ownership, transactions and idempotency before adding a route. Test an interrupted response followed by the same request against a temporary database. Expect one write. Rehearse schema upgrades and rollback on representative fixtures.',
  ],
  'role:platform': [
    1,
    'Safe operations',
    'Document dependencies, health signals and recovery steps. Test startup with one dependency unavailable. Verify timeouts, capped retries and useful redacted diagnostics. Rehearse recovery locally and never deploy from a check.',
  ],
  'role:data': [
    1,
    'Reproducible datasets',
    'Record source schema, units, timezone and expected cardinality. Test duplicate and late rows, nulls and a schema change. Reprocess the same partition twice and reconcile row counts and totals against the source.',
  ],
  'role:model': [
    1,
    'Quality and cost',
    'Freeze representative tasks and evaluate against the current baseline at equal budgets. Separate retrieval misses from generation errors. Record success, grounded citations, latency and total cost including retries. Use synthetic fixtures and check fallback behavior.',
  ],
  'role:tooling': [
    1,
    'Consumer contracts',
    'Test a clean consumer project, paths with spaces and noninteractive input. Keep machine output on stdout and diagnostics on stderr. Verify exit codes, cancellation, repeated invocation and compatibility with existing scripts.',
  ],
  'role:qa': [
    1,
    'Workflow acceptance',
    'Record the build, platform and starting fixture. Exercise first use, failure and recovery, then repeat with upgraded data. Assert the saved result after restart. Distinguish measured success, skipped checks and human review.',
  ],
  'role:xr': [
    2,
    'OpenXR pose, stereo overlays and warm-headset checks',
    'Reuse vr-interactions and headset-speed. Verify tracked HMD pose, centered comfort vignette, stereo overlays, grip hysteresis, aim/grip pitch, bounded haptics, HMD-yaw holsters and warm standalone frame/thermal budgets on real hardware. Mark untested feel awaiting headset review.',
  ],
  'role:mobile-game': [
    1,
    'Touch and thermal playtests',
    'Verify simultaneous touches, interruptions during a reward and safe resume with no double grants. Compare frame timing, battery and memory at launch and after sustained play. Test a smaller screen and the slowest supported device.',
  ],
  'role:luau': [
    1,
    'Studio ownership',
    'Map Rojo paths before editing. Exercise two clients and a round reset in an isolated place. Check authoritative rewards and late joins from both clients. Separate editor output from test server output.',
  ],
  universal: [
    2,
    'Task scope and evidence',
    'Start from the project decisions, target devices and pinned versions. Agree on one observable user outcome and a regression check. Coordinate ownership before editing shared scenes or binary assets. Report build, device, evidence and what still needs a human review.',
  ],
  'engine:unreal': [
    1,
    'Map checks and packaged profiling',
    'Check the .uproject association and plugins. Coordinate map edits even with One File Per Actor. Run relevant Data Validation and functional tests on the changed map. Check a cooked build for missing references. Compare cold and warm runs in Unreal Insights before blaming a frame spike on gameplay.',
  ],
  'engine:unity': [
    1,
    'Asset identity and player testing',
    'Use ProjectVersion.txt and the package lock. Move assets with their .meta files. Test pure logic in Edit Mode and input, physics and scene reload in Play Mode. Profile a device player build, checking allocations and render cost. On mobile test safe areas, suspend and resume on hardware.',
  ],
  'engine:godot': [
    1,
    'Scene lifecycle and physics checks',
    'Match project.godot features to the installed editor. Preserve resource UIDs. Step character movement in _physics_process and check at different render rates. Run the existing headless test harness with a completion signal. Reload scenes to catch duplicate signals and orphan nodes. Verify rendering in an exported build.',
  ],
  'engine:roblox': [
    1,
    'Studio and multiplayer checks',
    'Confirm the Studio place matches the project. Respect Rojo file ownership. Validate gameplay state on the server. In an isolated local session, use two clients to check replication, rejoining and round reset. Record client and server output separately. If Studio is unavailable, mark playtesting pending.',
  ],
  'role:studio-lead': [
    2,
    'Cross-discipline handoffs',
    'Choose the smallest end-to-end workflow. Agree on inputs, boundaries, acceptance checks and target devices before delegation. Assign only necessary specialists and coordinate ownership of shared files. Require independent replay on the same build.',
  ],
  'role:gameplay': [
    1,
    'Movement tuning and input recovery',
    'For constant gravity and apex height h at time t, gravity magnitude is 2h/t² and launch speed is 2h/t. For 2.4 m in 0.4 s use 30 m/s² and 12 m/s. Convert to engine units. Measure actual reach at several frame rates. Test interrupts, buffered input, landing and recovery after a cancelled action.',
  ],
  'role:world': [
    1,
    'Traversal and navigation greybox',
    'Block out using actual capsule clearance, camera height and measured jump range. A 4.8 m maximum jump suggests a forgiving 3.6 m trial gap. Test both directions, low-speed approaches and missed landings. Check navigation paths and watch a new player find the landmark without prompts before dressing the level.',
  ],
  'role:systems': [
    1,
    'Progression and economy simulation',
    'List sources, sinks and upgrade costs in a versioned table. At 12 coins earned and 4 spent per run, an 80 coin unlock takes 10 average runs from zero. Simulate weak and strong runs with fixed seeds. Check unlucky streaks, dead ends, runaway rewards and save compatibility before retuning.',
  ],
  'role:artist-3d': [
    1,
    'Scale, import and asset budgets',
    'Check a reference object at player scale before detailing. Verify pivot, transforms, normals, UVs, material slots and collider fit after import. Compare silhouette at actual camera distances across detail transitions. Measure texture memory and draw calls in a populated scene against the project budget.',
  ],
  'role:animator': [
    1,
    'Contact timing and transitions',
    'Mark anticipation, contact and recovery on the gameplay timeline. At 60 fps a 0.35 s windup lasts 21 frames. Check contact in slow motion on each rig. Test an interrupt just before contact and mid-recovery for duplicate events or a stuck state. Verify foot planting and hand sockets through blends.',
  ],
  'role:ui-ux': [
    1,
    'Readable and accessible game UI',
    'Test the smallest supported viewport, largest text and longest localized labels. Keep actions clear of cutouts and thumb occlusion. Walk focus and back navigation with each supported input. Pair color indicators with shape or text. Check HUD contrast against bright and dark gameplay and verify pause restores input.',
  ],
  'role:vfx': [
    1,
    'Readable effects under load',
    'Time windup, impact and decay against the actual gameplay event. Check hazard boundaries against collision and preserve enemy silhouettes. Stack effects in the busiest encounter and inspect overdraw, frame time and pool cleanup. Test reduced flashes and low quality with the same readable cues.',
  ],
  'role:audio': [
    1,
    'Mix and feedback checks',
    'Separate dialogue, music, ambience and effects buses. Trigger cues from confirmed events. Stress rapid repeats to catch double playback, clipping and voice stealing. Compare quiet and crowded scenes on headphones and speakers. Check directional cues and captions with audio muted, then reload to catch lingering loops.',
  ],
  'role:performance': [
    1,
    'Frame pacing and memory budgets',
    'Profile a repeatable route on target hardware. At 60 Hz the frame interval is 16.7 ms. Compare CPU and GPU timings, slow frames and peaks before and after one change. Separate cold shader stalls from sustained cost. Repeat scene loads for memory growth. On mobile retest after warming up and record thermal throttling.',
  ],
  'role:reviewer': [
    1,
    'Independent regression checks',
    'Start from the agreed behavior and exact build. Compare the change with the baseline, including serialized scenes and save formats. Reproduce boundary cases independently, such as cancelling during an animation. Give steps, expected and observed results, severity and a retest. Flag missing evidence separately.',
  ],
  'role:playtester': [
    1,
    'Reproducible human and automated tests',
    'Record build, device, controls, save state and seed. Test the intended path, a failed attempt, restart and a second completion. Observe a first-time player without coaching. Record time to first success and where they hesitate. Attach concise repro steps and local evidence. Keep comfort and fun pending until tested by people.',
  ],
};

export const STUDIO_PACKS: readonly StudioPack[] = [
  ...RESERVED.map((pack) => {
    const [version, news, body] = WRITTEN[pack.id as PackId];
    return { ...pack, version, news, body };
  }),
  ...VR_STUDIO_PACKS,
];
