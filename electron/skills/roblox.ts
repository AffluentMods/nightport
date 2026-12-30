// © 2026 Affluent Labs LLC. All rights reserved.
// Roblox-specific skills for Nightport game workspaces, aligned with server authority, ProfileStore
// persistence, R15/Content Maturity, Input Action System, Unified Lighting, Modular Audio API,
// device-tier mobile RAM budgets, explicit Studio target checks, and local-first checkpoints.
// Pure data, no Electron imports. Not in BUILTIN_SKILLS: a chat has them only while Roblox support is on for its
// project (project.ts), and then finds them when they fit, whatever `mode` says here.
import type { BuiltinSkill } from './builtin';

/** What each of them is read with: Nightport reaches no Studio itself, and the notes are a choice of their own. */
export const ROBLOX_LIMITS =
  "Nightport has no connection to Roblox Studio of its own. Do a step that needs Studio only when this chat has a tool for it that answers, else say what is left to do there. Never report something as seen or tested in Studio when it wasn't. Leave knowledge/human/ to its owner, and don't make a knowledge folder that isn't there.";

export const ROBLOX_SKILLS: readonly BuiltinSkill[] = [
  {
    name: 'roblox-safe-remotes',
    title: 'Safe remotes & server authority',
    group: 'Games',
    game: 'roblox',
    does: 'Validates every Blink/RemoteEvent packet on the server and never trusts client state.',
    when: 'When adding or editing any RemoteEvent, RemoteFunction, Blink schema, combat hit, shop purchase, or inventory action.',
    asks: [
      'remote event',
      'remote function',
      'blink',
      'server authority',
      'anti exploit',
      'validate remote',
      'client trust',
    ],
    mode: 'always',
    steps: `1. Prefer typed buffer networking (Blink with SyncValidation) over ad-hoc RemoteEvents.
2. Treat every client argument as untrusted: check typeof(), NaN/inf (val == val and math.abs(val) < math.huge), finite ranges, and string length before using it.
3. Never accept prices, damage numbers, currency deltas, or target ownership from the client. Look them up from server-side tables.
4. Rate-limit every remote per player (token bucket or timestamp map) and clean up on Players.PlayerRemoving.
5. Check head-to-target line-of-sight raycast, velocity-adjusted range tolerance, cooldown, and per-swing hitlist deduplication on the server for combat and pickups.`,
  },
  {
    name: 'roblox-player-data',
    title: 'Player data & GDPR keys',
    group: 'Games',
    game: 'roblox',
    does: 'Saves player progress with ProfileStore session locking and clean UserId-keyed records for GDPR erasure.',
    when: 'When designing or changing DataStore persistence, inventories, leaderstats, or save migration.',
    asks: ['datastore', 'profilestore', 'save data', 'player data', 'gdpr', 'data loss', 'session lock'],
    mode: 'always',
    steps: `1. Use ProfileStore (successor to ProfileService) for 300s autosave, MessagingService lock conflict resolution, and store.Mock for offline testing.
2. Key every player record deterministically by UserId (e.g. "Player_" .. tostring(userId)) so Right to Erasure requests delete all data cleanly without scanning.
3. Version every schema (DataVersion = 1) and write idempotent reconcile/migration functions for missing keys.
4. Never wipe a player's data on load failure; kick safely if the profile cannot load.
5. Bind game:BindToClose to flush active profiles cleanly without exceeding the 30-second shutdown window.`,
  },
  {
    name: 'roblox-r15-devex-maturity',
    title: 'R15-only & content maturity compliance',
    group: 'Games',
    game: 'roblox',
    does: 'Enforces R15-only rigs for U.S. 18+ DevEx eligibility and completes Content Maturity compliance cleanly.',
    when: 'When setting up avatar rigs, custom characters, combat effects, or preparing a place for launch.',
    asks: ['r15 only', 'devex rate', 'content maturity', 'age rating', 'mild rating', 'custom rig', 'r6 fallback'],
    mode: 'always',
    steps: `1. Enforce R15 Only in Avatar Settings (or compliant >=12-joint custom rigs with 2+ torso parts and zero R6 fallback) to stay eligible for Roblox's U.S. 18+ DevEx rate; confirm current rates and eligibility in Roblox Creator Docs before launch.
2. Scale shorter/taller classes (e.g. 0.72x Dwarf) via R15 HumanoidDescription proportions instead of dropping to R6.
3. Complete the full Experience Guidelines / Content Maturity questionnaire before publishing so the experience is never stuck on an unrated restriction.
4. Use stylized shatter or dissolve effects instead of realistic gore for broad age reach; avoid Restricted triggers (visible organs, open wounds) in Moderate horror.`,
  },
  {
    name: 'roblox-mobile-gamepad',
    title: 'IAS mobile & controller ergonomics',
    group: 'Games',
    game: 'roblox',
    does: 'Builds cross-platform controls with Roblox Input Action System (IAS), DeviceSafeInsets, and thumb-arc mobile HUDs.',
    when: 'When building UI, controls, combat, movement, or menus.',
    asks: [
      'mobile controls',
      'touch ui',
      'input action system',
      'ias',
      'gamepad',
      'controller support',
      'phone layout',
      'vide',
    ],
    mode: 'fits',
    steps: `1. Use Roblox Input Action System (InputContext, InputAction, InputBinding) with swappable contexts (HubContext, CombatContext, MenuContext) and Exclusive Bindings (separate InputBinding per KeyCode and mobile UIButton).
2. Set ScreenGui.ScreenInsets = Enum.ScreenInsets.DeviceSafeInsets, use UIListLayout Flex / UIFlexItem, and read PreferredInput to swap PC keycaps, console glyphs, and touch buttons automatically.
3. Protect the bottom-left quadrant exclusively for the movement thumbstick and upper-right for camera drag; keep minimum tap targets at least 44x44px and primary combat/action triggers in a bottom-right thumb arc (68-76px).
4. Standardize reactive HUDs with spring micro-interactions (1.00 -> 0.94 -> 1.03 -> 1.00 over 120-180ms) and a Reduced Motion toggle.
5. Ensure every modal/shop has a clean Gamepad SelectionOrder and B-button / Back close handler.`,
  },
  {
    name: 'roblox-unified-lighting-audio',
    title: 'Unified Lighting & Modular Audio API',
    group: 'Games',
    game: 'roblox',
    does: 'Uses Unified Lighting, PBR MaterialVariants, and Roblox Modular Audio API with acoustic occlusion.',
    when: 'When setting up atmosphere, lighting, horror acoustics, or replacing legacy Sound objects.',
    asks: [
      'unified lighting',
      'lighting style',
      'audio api',
      'acoustic simulation',
      'audio emitter',
      'pbr preset',
      'atmosphere',
    ],
    mode: 'fits',
    steps: `1. Never use deprecated Lighting.Technology; configure Unified Lighting via LightingStyle (Realistic or Soft) and PrioritizeLightingQuality (Enabled for indoor/horror PBR + flashlight shadows; Disabled for wide outdoor arenas).
2. Disable Shadows on secondary fill lights and CastShadow on small clutter to hold 30 FPS mobile / 60 FPS PC.
3. Use Roblox's Modular Audio API (AudioPlayer -> Wire -> AudioEqualizer/AudioReverb/AudioLimiter -> AudioEmitter -> AudioListener on CurrentCamera -> AudioDeviceOutput) with AcousticSimulationEnabled = true and custom distance/angle attenuation.
4. For horror games with voice-chat mechanics, guarantee 100% non-VC parity via a diegetic VU Noise Meter driven by footsteps, sprinting, broken glass, and item drops.`,
  },
  {
    name: 'roblox-frame-budget',
    title: 'Frame budget & device-tier mobile RAM',
    group: 'Games',
    game: 'roblox',
    does: 'Keeps physics, draw calls, StreamingEnabled, and GUI memory inside 2 GB and 3-4 GB mobile RAM budgets.',
    when: 'When optimizing lag, adding lots of props/VFX, or tuning StreamingEnabled.',
    asks: [
      'frame budget',
      'fps drop',
      'lag',
      'optimize performance',
      'streaming enabled',
      'draw calls',
      'mobile ram',
      'memory leak',
    ],
    mode: 'fits',
    steps: `1. Profile first with MicroProfiler and ScriptProfiler; separate Script time, Physics time, and Render/GC spikes.
2. Budget by device RAM tier (practitioner targets, not fixed engine caps): keep 2 GB entry phones around 700-800 MB usable client RAM and 3-4 GB mid-range phones under ~1.1-1.3 GB. Measure on real target hardware in a live server console rather than Studio's device emulator, watch Enum.DeveloperMemoryTag.Gui for menu leaks, and test streaming stress at StreamingTargetRadius = 64.
3. Avoid per-frame Instance.new() or FindFirstChild chains inside RunService.Heartbeat; pool projectiles/VFX and cache references.
4. Turn off CanCollide, CanTouch, and CanQuery on decorative parts and VFX meshes; keep prop meshes under 2,000-4,000 triangles with one material for instancing.
5. With StreamingEnabled, use CollectionService tags and ModelStreamingMode (Atomic/Persistent) instead of assuming distant parts exist at startup.`,
  },
  {
    name: 'roblox-onboarding-analytics-moments',
    title: 'First-30s onboarding, Analytics & Moments',
    group: 'Games',
    game: 'roblox',
    does: 'Eliminates 30-90s bounce with instant live hubs, structured AnalyticsService funnels, and CaptureService clips.',
    when: 'When designing spawn/hub flow, telemetry funnels, viral clip triggers, or D1/D28 retention loops.',
    asks: [
      'onboarding',
      'first 30 seconds',
      'bounce rate',
      'analytics funnel',
      'capture service',
      'roblox moments',
      'retention',
    ],
    mode: 'fits',
    steps: `1. Follow the 3-beat onboarding cadence with zero blocking tutorial modals: Seconds 0-5 (instant lit hub + world-space floor trail), Seconds 5-15 (immediate tactile verb/equip), Seconds 15-30 (first shallow win + progress bar tick).
2. Instrument funnels with AnalyticsService:LogOnboardingFunnelStepEvent, LogFunnelStepEvent, and LogEconomyEvent (do NOT rely on LogCustomEvent for core funnels).
3. Wire CaptureService:TakeScreenshotCaptureAsync() and StartVideoCaptureAsync() + PromptSaveCapturesToGallery after peak moments (boss defeat, narrow escape), gated by PolicyService.IsContentSharingAllowed.
4. Design 10-15 minute core runs with 3 daily 10-minute bounties to support Creator Rewards (5R/day per qualifying Active Spender; confirm live rules in Creator Docs) and 28-day retention.`,
  },
  {
    name: 'roblox-economy-compliance',
    title: 'Economy & paid random items',
    group: 'Games',
    game: 'roblox',
    does: 'Handles Developer Products, Game Passes, and randomized crates safely under Roblox policy without P2W.',
    when: 'When wiring MarketplaceService, ProcessReceipt, shops, gacha/eggs, or currency sinks.',
    asks: [
      'process receipt',
      'dev product',
      'game pass',
      'monetization',
      'paid random',
      'loot box',
      'crate odds',
      'economy',
    ],
    mode: 'fits',
    steps: `1. Handle ProcessReceipt idempotently: record PurchaseId inside ProfileStore LastSavedData BEFORE returning Enum.ProductPurchaseDecision.PurchaseGranted.
2. Never grant a Developer Product on the client or inside PromptProductPurchaseFinished.
3. For any paid random item (eggs, crates, spins), check PolicyService:GetPolicyInfoForPlayerAsync(player).ArePaidRandomItemsRestricted and display exact drop-rate percentages before purchase.
4. Log every major currency source and sink with AnalyticsService:LogEconomyEvent.
5. Keep monetization non-P2W: VIP cosmetics/chat tags (99-599R), lobby-wide cosmetic/research boosters & friend gifting (49-499R), and private servers.`,
  },
  {
    name: 'roblox-playable-slice',
    title: 'Playable slice in one evening',
    group: 'Games',
    game: 'roblox',
    does: 'Cuts a game idea down to one playable 60-second loop with local-first checkpoints and explicit studio_id targeting.',
    when: 'When starting a new Roblox game or when scope is growing faster than playable builds.',
    asks: ['playable slice', 'vertical slice', 'mvp', 'start a new game', 'first playable', 'one evening'],
    mode: 'fits',
    steps: `1. Define the 30-60 second core loop in three verbs (e.g. Move -> Fight/Gather -> Bank/Upgrade) and a Spatial Greybox & Sightline Contract (focal landmark visible from spawn, 2-3 flanking loops per room).
2. Build with graybox parts first: zero custom cosmetics until the loop feels fun in an actual Studio playtest.
3. Ship one arena/floor, one enemy/hazard, one reward feedback loop, and a clean round reset.
4. Keep Git as the source of truth: run source review and static checks (rojo sourcemap, stylua, selene, luau-lsp, rojo build) and save a local-first checkpoint (Git commit + local .rbxl/.rbxlx build) before any Studio action.
5. Before Studio actions, discover instances with list_roblox_studios, explicitly target the current studio_id, verify the target place plus ReplicatedStorage/NightportMarker GameId for adopted games, stop on any ambiguity or mismatch, and reselect studio_id after close/reopen or reconnect. Report source review / static checks separately from live Studio test evidence, and write deferred v2 items in knowledge/agent/ if the project has that folder, else list them in your answer.`,
  },
  {
    name: 'roblox-game-feel',
    title: 'Combat hitboxes, hitstop & game feel',
    group: 'Games',
    game: 'roblox',
    does: 'Replaces .Touched() melee with client-predicted ShapecastHitbox, 35-70ms hitstop, camera trauma, and layered audio.',
    when: 'When building combat or when gameplay works technically but feels flat, floaty, or unresponsive.',
    asks: ['game feel', 'juice', 'feels flat', 'hitstop', 'screen shake', 'hitbox', 'shapecast', 'melee combat'],
    mode: 'fits',
    steps: `1. Never use .Touched() for melee hitboxes: use client-side ShapecastHitbox (Blockcast/Spherecast/Raycast) for swings and SpatialQuery/OverlapParams for AoE, validated on the server via Blink.
2. Layer 6 synchronized impact cues: exaggerated wind-up/snap animation, 35-70ms hitstop (damagebox slightly smaller than visual mesh), damped spring camera trauma (respecting Reduced Motion), enemy Highlight hit-flash + stagger, server-managed knockback network ownership, and surface-matched audio with 0.94-1.06 pitch variation.
3. Use short, readable telegraphs before enemy attacks (color flash + wind-up sound) so hits feel fair.
4. End every reward moment with clear visual + audio punctuation (number pop, particle burst, rising chime).`,
  },
  {
    name: 'roblox-playtest-notes',
    title: 'Playtest notes & triage',
    group: 'Games',
    game: 'roblox',
    does: 'Turns raw playtest observations and Studio console logs into a ranked fix list, separating source review from live Studio evidence.',
    when: 'After a Studio playtest or multiplayer test session.',
    asks: ['playtest notes', 'triage bugs', 'after playtest', 'console errors', 'test session'],
    mode: 'fits',
    steps: `1. Discover open Studio windows with list_roblox_studios, explicitly target the current studio_id, verify the target place plus ReplicatedStorage/NightportMarker GameId for adopted games (stopping on ambiguity/mismatch and reselecting studio_id after close/reopen or reconnect), and take a local-first checkpoint before making Studio edits.
2. Separate Console/Script errors (P0 crashes, nil index, infinite yield) from feel/balance issues (P1) and nice-to-haves (P2).
3. For each bug, record: exact repro steps, Server vs Client output log, and the file:line that owns it.
4. Fix P0 blockers and softlocks first; never add new features while a round-breaking bug is open.
5. Re-test the exact repro in the targeted Studio session after fixing and report source review / static checks (stylua/selene/luau-lsp/rojo build) separately from live Studio test evidence.`,
  },
  {
    name: 'roblox-multiplayer-rules',
    title: 'Multiplayer replication & late joiners',
    group: 'Games',
    game: 'roblox',
    does: 'Ensures round state, visuals, and cleanup work for 2+ players including mid-round joiners and leavers.',
    when: 'When implementing rounds, lobbies, teams, replication, or shared world objects.',
    asks: ['multiplayer', 'late join', 'replication', 'player leaving', 'round state', 'two players'],
    mode: 'fits',
    steps: `1. Store authoritative round/match state on the server (Attributes or ReplicatedStorage State table) so late joiners read current state on join without missing past FireAllClients events.
2. Clean up every per-player connection, maid/trove, spawned pet/tool, and table entry on Players.PlayerRemoving.
3. Guard every character lookup: player.Character and HumanoidRootPart can be nil during respawn or death.
4. Test with at least 2 simulated clients in Studio (or Local Server) to catch ownership, UI overlap, and disconnect edge cases.`,
  },
];
