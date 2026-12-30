---
id: B-11
type: blueprint-card
domain: genres
status: draft
studio_verified: no
last_verified: 2026-12-19
review_cycle_days: 180
description: 'Tycoon and dropper simulator blueprint: 10-second first purchase, visible conveyors, exponential pricing, and rebirth scaling.'
when_to_use: 'Designing or tuning a tycoon, factory, shop, or supply-chain game.'
tags:
  - playbook/roblox
  - genre/tycoon
---

# B-11 Tycoon and dropper simulator

**Blueprint.** Treat the tuning below as starting hypotheses. Record one tested build's choices after playtesting.

## Core loop

1. **Claim plot (5 s):** Big glowing arrow guides player to an open plot; stepping on the first free button spawns Dropper 1 immediately.
2. **Collect and expand (60 s):** Watch physical parts ride the conveyor into the collector, hear coin pitch escalate on collect, step on glowing green pads to unlock upgrades, walls, and second floor.
3. **Rebirth (15 to 25 min):** Reset plot for a permanent multiplier, exclusive cosmetic/machine, and leaderboard rank.

## Economy rules

- Cost growth `1.15x` to `1.22x` per upgrade tier; income growth slightly slower (`1.12x` to `1.16x`) so players feel steady anticipation without hitting a 20-minute wall.
- Cap active physical dropper parts per plot (20 to 30 max) and pool/recycle meshes on the client while computing exact earnings on the server (`P-06`, `P-20`).

## Monetization

- 2x Cash Game Pass, Auto-Collect Game Pass, Instant Rebirth / Starter Booster Pack, and plot cosmetic themes.

## Traps

- Spawning hundreds of server-simulated physics parts per plot and tanking server heartbeat below 20 Hz.
- Leaving players idle with nothing to do while waiting for cash: add an active boost button, mini-delivery, or crate-catch side activity.

## Limits

- Offline earnings must be capped (e.g. 4 to 12 hours max) and computed strictly from `os.time()` deltas on the server.
- Unverified starting hypotheses (`studio_verified: no`): validate economy curves and plot part budgets in Studio playtests before locking numbers.

## Tests that pay off

Play through the checklist below on mobile and desktop, recording where players fail or leave.

## Review checklist

- [ ] First dropper and first paid upgrade happen within 45 seconds of join.
- [ ] Active dropper parts are strictly capped per plot so 8 full plots stay at 60 FPS.
- [ ] Rebirth multiplier persists cleanly across ProfileStore saves (`P-07`).

Back to [the index](_40-genres-moc.md).
