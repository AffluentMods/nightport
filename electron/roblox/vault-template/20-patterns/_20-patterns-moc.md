---
id: MOC-20
type: moc
domain: engineering
status: active
last_verified: 2026-12-13
review_cycle_days: 90
description: 'Index of the code pattern cards: one line per card, grouped by area.'
when_to_use: 'Open before writing game code: data, purchases, remotes, rounds, input, UI, audio, teleports, streaming.'
tags:
  - playbook/roblox
  - moc
---

# 20 Code patterns

Luau patterns a game builds on, each with --!strict code. Every block was statically checked against Roblox's Luau API definitions and formatted (with pure helper blocks executed in standalone Luau). None is Studio runtime-verified yet: every card stays `status: draft` and `studio_verified: no` until it has been verified in an isolated throwaway place in Studio. One line per card; open only what the task needs.

## Architecture

- [P-01](P-01-single-entry-bootstrap.md) One server script, one client script: One Script per side loads every ModuleScript in name order: Init all, then Start all. No framework, no hidden order.
- [P-02](P-02-task-library-and-cleanup.md) The task library and cleaning up after yourself: Use task.wait, task.spawn, task.defer and task.delay, never wait or spawn; keep every connection in a cleaner and disconnect it.

## Gameplay

- [P-03](P-03-round-state-machine.md) A server-owned round and lobby state machine: Rounds as a pure state machine (Lobby, Countdown, Playing, Results) the server ticks; clients only see the state.
- [P-21](P-21-juice-vfx-and-hitstop.md) Juice, VFX flipbooks, and hitstop: Client-only camera kick, hitstop animation freeze, 4x4 flipbook bursts, and pitch-varied SFX.
- [P-22](P-22-ai-enemy-behavior-state-machine.md) AI enemy behavior state machine: Server-authoritative Patrol/Investigate/Chase/Attack/Stunned with PathfindingService and stuck recovery.

## Testing

- [P-04](P-04-testing-pure-modules.md) Test the rules in plain Luau: Keep rules (prices, damage, rounds, rewards) in pure ModuleScripts and test them in plain Luau before Studio ever runs.

## Security

- [P-05](P-05-per-player-rate-limit.md) A per-player rate limit for every remote: A token bucket per player and remote: a few quick calls are fine, a flood is dropped and counted. Pure and tested.
- [P-12](P-12-validate-remote-arguments.md) Validate every remote argument on the server: Check type, range, finiteness, length and ownership of every client argument; never InvokeClient; mind what tables lose.
- [P-20](P-20-server-authority.md) Server Authority for fair movement and physics: Workspace.AuthorityMode Server: the server simulates, clients predict and roll back; gameplay runs in BindToSimulation.
- [P-24](P-24-anti-exploit-movement-and-combat.md) Anti-exploit for movement and combat: Server-side cooldown, reach, LOS, finite-number hygiene, and rubber-band movement correction.

## Economy

- [P-06](P-06-economy-curve-module.md) The economy as one tested curve: Prices and rewards come from one pure module with a growth curve, and its tests state the time to the next goal.

## Data

- [P-07](P-07-player-data-profilestore.md) Player data with ProfileStore: Load each player with ProfileStore (session locked, autosaved, reconciled), keyed User\_{UserId}; kick on a failed load.
- [P-08](P-08-datastore-update-with-retry.md) A DataStore write that survives throttling: UpdateAsync with pcall, exponential backoff and jitter; a non-yielding transform; BindToClose finishes within 30 seconds.
- [P-19](P-19-leaderboards.md) Leaderboards: leaderstats now, OrderedDataStore for all time: A leaderstats folder for the in-server list, and an OrderedDataStore with integer scores keyed by UserId for global and friends boards.

## Monetization

- [P-09](P-09-developer-product-receipts.md) Developer products granted once and only once: One ProcessReceipt for every product: grant, record the PurchaseId in the saved profile, then return PurchaseGranted.
- [P-10](P-10-game-pass-ownership.md) Game passes checked on the server, every time: Check UserOwnsGamePassAsync on the server whenever access matters, grant on PromptGamePassPurchaseFinished there, never trust the client.
- [P-11](P-11-paid-random-items-gate.md) Paid random items: odds that add up, and the PolicyService gate: Odds tables that sum to exactly 100 percent, shown before any spend, and a PolicyService check that blocks restricted players.

## Safety

- [P-13](P-13-filter-player-text.md) Filter every piece of player text: Player-typed text shown to others (signs, pet names, notes) goes through TextService on the server, and again when loaded.

## Networking

- [P-14](P-14-teleport-with-retries.md) Teleports that retry, and parties that stay together: TeleportAsync from the server with TeleportOptions, pcall and retries, TeleportInitFailed handled; ReserveServer is retired.
- [P-23](P-23-memorystore-matchmaking-and-lobbies.md) MemoryStore matchmaking and lobbies: Cross-server party queueing with SortedMaps, short TTLs, and graceful in-server fallback.

## Analytics

- [P-25](P-25-analytics-funnel-and-ab-testing.md) Analytics funnel and A/B testing: Onboarding funnel steps, economy faucets/sinks, and disciplined single-variable A/B tests.

## Performance

- [P-15](P-15-streaming-safe-client.md) Client code that works with streaming on: With StreamingEnabled, parts may not exist on the client yet: wait with a timeout, mark must-have models Persistent, prefetch before moving.

## Input

- [P-16](P-16-input-action-system.md) Controls with the Input Action System: Gameplay controls as InputContext, InputAction and InputBinding with a key, a gamepad button and a touch button each.

## Ui

- [P-17](P-17-responsive-ui.md) UI that fits a phone, a laptop and a TV: Scale sizes, flex layouts, min and max sizes, safe insets, and one style sheet with tokens instead of per-button colors.

## Audio

- [P-18](P-18-audio-api-wiring.md) Sound with the Audio API: AudioPlayer wired to AudioDeviceOutput for UI sounds, and to an AudioEmitter on a part for sounds in the world.
