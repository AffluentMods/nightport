---
id: B-12
type: blueprint-card
domain: genres
status: draft
studio_verified: no
last_verified: 2026-12-19
review_cycle_days: 180
description: 'Obby and movement challenge blueprint: checkpoint pacing, generous coyote time, visible climb progress, and fair skip monetization.'
when_to_use: 'Designing an obby, tower climb, parkour race, or slap/troll obstacle game.'
tags:
  - playbook/roblox
  - genre/obby
---

# B-12 Obby and movement challenge

**Blueprint.** Treat the tuning below as starting hypotheses. Record one tested build's choices after playtesting.

## Core loop

1. **Instant motion (3 s):** Spawn facing the first jump with zero dialogue. First 5 stages are 95%+ passable to establish rhythm.
2. **Escalating rhythm (1 to 3 min per zone):** Alternate jump cadence (blocks, kill bricks, moving platforms, wall-hops, spinner bars) with a loud, glowing checkpoint every 15 to 30 seconds.
3. **Summit & prestige (10 to 20 min):** Reach the winner podium, earn trails/crowns/titles, and either race the timer or enter harder/troll servers.

## Feel and controls

- Keep moving platforms synced cleanly (`CFrame` or `LinearVelocity`, never deprecated BodyMovers per `G-005`).
- Set `Workspace.FallenPartsDestroyHeight` carefully (`G-037`) and add instant respawn (<0.4 s) on lava/void touch so dying never feels sluggish.
- Show a crisp top progress bar (`Stage 14 / 100`) with friends' avatars pinned along the bar for silent competition.

## Monetization

- Skip Stage (low-priced Developer Product, e.g. 15-29 Robux), Speed/Gravity Coil Game Passes (disabled in pure ranked speedrun mode), and Trail/Aura cosmetics.

## Traps

- Unfair pixel-perfect jumps on stage 2 that cause 60% of mobile players to quit before minute 1.
- Thin 0.2-stud kill bricks that clip through player feet due to frame timing.
- Letting troll items permanently soft-lock another player at spawn.

## Limits

- Client owns character physics in Roblox: validate stage progression order and minimum clear time on the server (`P-24`) to stop instant-win teleports.
- Unverified starting hypotheses (`studio_verified: no`): validate jump clearances and mobile touch flow in Studio playtests before locking numbers.

## Tests that pay off

Play through the checklist below on mobile and desktop, recording where players fail or leave.

## Review checklist

- [ ] Every jump in Stages 1 to 10 is cleared comfortably on mobile touch controls.
- [ ] Respawn after falling takes under 0.5 seconds.
- [ ] Server checks checkpoint sequence so exploiters cannot jump from Stage 1 to Stage 100.

Back to [the index](_40-genres-moc.md).
