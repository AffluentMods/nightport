---
id: B-04
type: blueprint-card
domain: genre
status: active
last_verified: 2026-12-13
review_cycle_days: 90
description: 'Players scoop pickups to grow, weapons fire on their own, bonking spills half the XP; bots fill to a lively count.'
when_to_use: 'Building an .io style arena: grow by collecting, fight by steering, short lives, one big shared map.'
tags:
  - genre/roblox
---

# B-04 The .io arena: grow, auto-fire, bonk

**Blueprint.** Each player drives a small vehicle or creature across one big arena, scooping pickups to level up. Weapons rolled on a die fire automatically along the heading, so players aim by steering. Bonking another player spills half their XP as pickups and pays gold for permanent upgrades. Lives are short, so every death is a quick restart.

## First minute

A free first weapon roll and a 3-second spawn shield; level 5 and a first evolution (pick 1 of 3 cards) by about 45 seconds; a first bonk around 90 seconds. Lives last 3 to 8 minutes; a boss every 10 minutes and a treasure chest between bosses pace the session.

## Systems

- Server: boxes (players), combat and shots (every projectile simulated on the server and sent in a few batched remotes per frame), bots, bosses, pickups, powerups, the lobby-to-arena flow (an attribute says where each player is), profiles, shop, boards, community.
- Movement: the client drives its own hull with a LinearVelocity controller; the server checks speed. Player-to-player physics off; each client pushes itself out of overlaps. Re-assert network ownership after any weld change.
- Pure shared rules and movement modules, so they test outside Studio; levels and scenery as data.

## One tested build's numbers

- 16 players a server; bots top up to 20 (at least 4, at most 16 bots); when a player joins one bot leaves quietly every 4 seconds. Bots are named from a 72-name pool ending in "[AI]", and nothing paid may target them.
- Arena 900 studs with 750 pickups worth 2 to 120 XP; a 250 XP jackpot pickup every 75 seconds.
- XP to level L = 15 x (L - 1)^2; stats and cards stop at 60 though levels continue, rerolling the weakest weapon every 5 levels. Rescale the model only after a 5.5 percent size change (rescaling lags).
- Death keeps 50 percent of XP; killing someone 10 or more levels lower spills only 40 percent; no reset in the first 60 seconds of a life.
- Weapon odds 1 in 3/8/25/100/500/5,000 for Uncommon to Secret, an Epic within 15 rolls.

## Money

x2 gold, VIP, a pass adding a top weapon to the roll pool, a roll-two-keep-one pass; Revive (once per death, never rerolls anything) and gold packs. Gold buys rerolls and luck, so gold packs and luck passes are paid random items: odds before purchase, hidden on the server for restricted players. A "revenge" product that ends another player's run with Robux is risky; if used, give the victim a free revive.

## Retention

A daily playtime gift ladder, a free revive every hour, permanent armory upgrades, a weapon collection with versions, boards with the top three on a lobby podium, a bounty crown on the leader.

## Tests that pay off

A headless simulator that reads the same Config the game reads, run for many seeds; the pure rule modules run in plain Luau (P-04); a read-only review pass on every batch of changes; then a numbered Studio checklist the owner plays, one letter per fix, that names the exact place file to open.

## Traps

- Rerolls that pay back more than they cost become a farm: cap a paid reroll's payback under 70 percent of its price.
- Scaling a model on the server with ScaleTo hands ownership back to the server and lags.
- Touching the humanoid before the character is in Workspace caused a respawn loop: wait for character:IsDescendantOf(workspace).
- A purchase prompt while data has not loaded: never prompt when the save is not ready.
- Rewarding likes is against the rules; even a like goal for everyone is a policy grey area (G-031).

## Limits

- Numbers here are one tested build's choices from 2026, not Roblox rules: re-check them with a simulator against your own Config before relying on them, and re-check every policy line against the linked docs.

## Review checklist

- [ ] Projectiles are simulated on the server.
- [ ] Bots are tagged [AI] and never targets of paid actions.
- [ ] Paid rerolls pay back under 70 percent.

## Sources

- Paid random items policy, Roblox Creator Docs: https://create.roblox.com/docs/production/monetization/paid-random-items
- PolicyService, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/PolicyService
- Developer products, Roblox Creator Docs: https://create.roblox.com/docs/production/monetization/developer-products
- Server authority, Roblox Creator Docs: https://create.roblox.com/docs/projects/server-authority

Back to [the index](_40-genres-moc.md).
