---
id: B-08
type: blueprint-card
domain: genre
status: active
last_verified: 2026-12-13
review_cycle_days: 90
description: 'Eight lanes side by side, a crowd of clones grows through gates, everyone fights one boss at the end; bots fill lanes.'
when_to_use: 'Building a runner where players grow a crowd through choices on the road and fight together at the end.'
tags:
  - genre/roblox
---

# B-08 Lane crowd runner against a boss

**Blueprint.** Up to eight players run side by side on their own lanes while a crowd of clones shoots ahead of each. On the road they break blocks to free clones, pick gates (+N, x2, a dice gate), jump obstacles and pick perks. At the end every lane fights one shared boss. Between runs, free rolls upgrade the weapons the crowd uses.

## First minute

A camp with a 20-second timer (READY skips it), a 3-2-1 countdown, an easy first gate, a coach that says ROLL then READY. Everyone starts with the same basic weapon. A run cycle is about 2 to 2.5 minutes.

## Systems

The road is generated from (stage, seed) by a shared module, identical on server and clients. The server runs camp, countdown, rush, boss and results at 20 Hz and rewinds steering by ping. Clients pool crowd parts and move them with BulkMoveTo, and stream scenery in short segments.

## One tested build's numbers

- 8 lanes; run speed 20, steering 24; jump cooldown 1.4 seconds; one x2 gate and one dice gate per road; perk gates twice a road.
- Enemy HP scales by (crowd / expected)^0.75, clamped 0.3 to 12, so lucky gates do not trivialize a road.
- Boss HP about 20 x the whole server's damage per second, so the fight lasts about 20 seconds whatever the mix.
- A fresh player clears stage 1 about two times in three; standing still clears nothing (it must finish last).
- Rebirth from stage 15 for +50 percent coins and +25 percent damage; offline coins at 50 percent for up to 8 hours.

## Money

x2 coins, a luck pass (a paid random item: odds shown, hidden for restricted players by the server), a fast-roll pass, a cheap revive, a coin pack.

## Retention

A daily streak, playtime gifts, quests, rebirth, a weapon index with a small bonus each, a podium for the top three after every run, a new world every 5 stages, bots on empty lanes and on the podium.

## Tests that pay off

A headless simulator that reads the same Config the game reads, run for many seeds; the pure rule modules run in plain Luau (P-04); a read-only review pass on every batch of changes; then a numbered Studio checklist the owner plays, one letter per fix, that names the exact place file to open.

## Traps

- Two x2 gates and two dice gates could multiply a crowd about 49 times: limit multipliers per road and scale enemies by crowd size.
- Standing in the middle played itself: pillars between doors, fire aimed at the lead band, hazards that need input.
- Holding jump gave immunity; a revive that wiped the crowd again at once; AUTO completing a ROLL quest by itself: review every rule against idle play.
- Parts are capped at 2,048 studs: stream long roads in segments.
- Pooled parts parked under FallenPartsDestroyHeight are destroyed: park them high.
- Checking PolicyService on the client only: a cheater skips it. Gate paid random items on the server (P-11).

## Limits

- Numbers here are one tested build's choices from 2026, not Roblox rules: re-check them with a simulator against your own Config before relying on them, and re-check every policy line against the linked docs.

## Review checklist

- [ ] An autopilot simulator balances clear rates before Studio.
- [ ] Idle and middle-lane play cannot win.
- [ ] Paid random items are gated on the server.

## Sources

- Paid random items policy, Roblox Creator Docs: https://create.roblox.com/docs/production/monetization/paid-random-items
- PolicyService, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/PolicyService
- WorldRoot:BulkMoveTo, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/WorldRoot

Back to [the index](_40-genres-moc.md).
