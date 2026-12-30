---
id: B-10
type: blueprint-card
domain: genres
status: draft
studio_verified: no
last_verified: 2026-12-19
review_cycle_days: 180
description: 'Co-op extraction horror blueprint: quota loop, sound-reactive threats, elevator extraction vote, PSX mood, and fair revive mechanics.'
when_to_use: 'Designing or balancing a co-op survival/extraction horror game.'
tags:
  - playbook/roblox
  - genre/horror
  - co-op
---

# B-10 Co-op extraction horror

**Blueprint.** Treat the tuning below as starting hypotheses. Record one tested build's choices after playtesting.

## Core loop

1. **Hub prep (30 to 60 s):** Warm, safe lobby with visible quota board, sell counter, upgrade shop, and squad bonus sign. Players buy flashlights, stamina, or carry upgrades.
2. **Facility run (3 to 5 min):** Elevator drops squad into cold, dark procedural/modular rooms. Players scavenge tiered loot (Common -> Mythic), manage inventory weight/stamina, and react to sound-driven and sight-driven threats.
3. **Extraction vote:** Reach the elevator with loot, hit Quota, then vote **Extract** (bank safely) or **Go Deeper** (higher multiplier, deadlier shift).

## Key systems and tuning

- **Audio & lighting contrast:** Warm amber hub vs cold green-grey facility (`Lighting.FogEnd`, flickering tube lights, dry close-mic SFX).
- **Threat variety:** Pair at least two contrasting behaviors: a **sound-hunter** (patrols, investigates sprint/drop noises, chases) and a **line-of-sight statue** (freezes when lit/watched, snaps closer in the dark).
- **Downed & revive loop:** Never instant-kill on first mistake in co-op. Crawl state + 4-second teammate revive creates the best voice/chat panic moments.

## Monetization

- Cosmetic flashlight skins, emote packs, VIP lobby pedestal, and non-P2W squad luck boosts (server-wide so friends celebrate).

## Traps

- Pitch-black maps where players literally cannot see doorways on dim phone screens: always keep subtle floor bounce light or flashlight rim visibility.
- Unwinnable spawns where a monster camps the elevator door on frame 1.
- Solo players unable to finish quota: scale quota cleanly by squad size (`1` to `4` players).

## Limits

- Pathfinding across narrow doorways fails if props block navmesh width: enforce 6+ stud wide corridors and `CanCollide = false` on small clutter.
- Unverified starting hypotheses (`studio_verified: no`): validate pacing, quotas, and AI behavior in real Studio playtests before locking numbers.

## Tests that pay off

Play through the checklist below on mobile and desktop, recording where players fail or leave.

## Review checklist

- [ ] Quota scales cleanly for 1, 2, 3, and 4 players.
- [ ] Threat AI cannot enter the safe elevator interior while doors are closing.
- [ ] Playable on a dim mobile screen with readable silhouettes.

Back to [the index](_40-genres-moc.md).
