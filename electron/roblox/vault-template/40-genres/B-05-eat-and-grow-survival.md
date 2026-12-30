---
id: B-05
type: blueprint-card
domain: genre
status: active
last_verified: 2026-12-13
review_cycle_days: 90
description: 'Eat to grow through stages, hide from bigger players, server events that hit the big ones hardest, keep progress on death.'
when_to_use: 'Building an eat-and-grow survival game: creatures, fish, bugs, cells, with stages and a food chain.'
tags:
  - genre/roblox
---

# B-05 Eat and grow survival

**Blueprint.** Players are small creatures in a big world. They eat food, prey and remains to level up through stages, choose when and where to transform, and hide from bigger players. A timed server event hits the yard every few minutes. On death they keep their meta currency and hatch again with a fresh cosmetic roll.

## First minute

Tap HATCH; a reveal names the cosmetic roll. Spawn in a nursery only the smallest stage fits, with a 10-second shield; one arrow points at the first food. Level 2 at about 15 seconds, the second stage at about 2 minutes. Sessions of 13 to 18 minutes, built around a 15-minute event cycle.

## Systems

Server: creatures (hatch, growth, transform, bites, damage), food, prey (about 80 agents, each player sent only those within 180 studs, ten times a second), bots, events, data, shop and receipts, the world build. Shared: rules, mutations, looks, leg IK, a model kit, Config. Client: a surface crawler, an animator writing joint transforms, the camera, flight.

## One tested build's numbers

- XP to level L = 12 x (L - 1)^2.1; HP x1.09 and bite x1.07 per level. Stages at levels 1 to 6, 7 to 14, 15 to 30; a top form earned by surviving two server events as an adult.
- Transform takes 5 to 8 seconds at half damage. Remains hold 30 percent of the victim's XP. Kill reward 10 + 3 x the victim's level, x0.5 one stage down, x0.1 two or more down, half from bots.
- Events at minutes 5, 10 and 15; the biggest sweeps lanes with a 3-second warning.
- 20 players; bots top up to 14 creatures. Make the world denser, not bigger.
- Roster of 8 creatures, 3 free; cosmetic Epic 1 in 20 with pity in 12 hatches; the luck ladder capped where every hatch would become Epic.

## Why these games fade, and the fixes

Babies die in seconds and one apex rules the server. Fixes: size-gated hiding spots, almost no reward for eating much smaller players, a bounty crown on the biggest, and events that hurt the biggest the most. A paid revive for the apex works against all of these: if sold, allow it once per life.

## Money

x2 meta currency, x2 growth (a real fight edge: say so), VIP without luck, creature unlocks also buyable with earned currency, luck passes and currency packs treated as paid random items, a once-per-life revive.

## Tests that pay off

A headless simulator that reads the same Config the game reads, run for many seeds; the pure rule modules run in plain Luau (P-04); a read-only review pass on every batch of changes; then a numbered Studio checklist the owner plays, one letter per fix, that names the exact place file to open.

## Traps

- Grazing outearned hunting until it was cut: simulate every food source, not just kills.
- Overhangs and steep branches trap climbing creatures: climbable surfaces rise under 50 degrees; sink round logs into the ground.
- Planted-foot IK breaks at speed: cap steps per second.
- A ViewportFrame in a world BillboardGui does not draw (G-033).
- Show a loading screen until the world has really streamed in.

## Limits

- Numbers here are one tested build's choices from 2026, not Roblox rules: re-check them with a simulator against your own Config before relying on them, and re-check every policy line against the linked docs.

## Review checklist

- [ ] Eating much smaller players pays almost nothing.
- [ ] Events threaten the biggest players most.
- [ ] Phone performance checked with the full prey count.

## Sources

- Paid random items policy, Roblox Creator Docs: https://create.roblox.com/docs/production/monetization/paid-random-items
- PolicyService, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/PolicyService
- Instance streaming, Roblox Creator Docs: https://create.roblox.com/docs/workspace/streaming

Back to [the index](_40-genres-moc.md).
