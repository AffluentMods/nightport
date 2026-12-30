---
id: B-07
type: blueprint-card
domain: genre
status: active
last_verified: 2026-12-13
review_cycle_days: 90
description: 'One to four chefs, timed shifts, star ratings per level, predicted client actions on shared pure rules; versus only as a side mode.'
when_to_use: 'Building a co-op kitchen, restaurant or assembly game with timed orders and a level campaign.'
tags:
  - genre/roblox
---

# B-07 Co-op cooking chaos

**Blueprint.** One to four chefs work a timed shift: grab, chop, cook, plate, serve and wash, with fires to put out. Stars per level unlock the next level and world; gold buys personal upgrades and cosmetics. Every action is a pure rule shared by server and client, so the client predicts and the server decides.

## First minute

Into the kitchen at once; arrows teach one step at a time (bun, patty, plate, serve) and the first order is served inside 60 seconds. A tutorial that deliberately burns something teaches fires in a safe moment. First star by 3 minutes, first upgrade by 5; sessions of 13 to 18 minutes.

## Systems

- Shared pure kitchen rules: every grab, use and throw is a function on a plain table. The server decides with it; the client predicts with the same functions and replays unconfirmed actions, so prediction cannot drift. One remote carries diff patches; timers travel as start times so clients animate progress bars themselves. No physics; chef collisions off.
- One authoritative session per kitchen; a pool of kitchens on a grid far from the hub (no teleports, so everything runs in a Studio test); door mats as party queues with a host and 1 to 4 seats.
- Content as data: foods, cookers, recipes, upgrades and the campaign in one Config; each level has a solo map and a crew map generated from text maps, and a checker rejects unplayable maps.

## One tested build's numbers

- Shifts of 180 seconds; guests every 20/15/12.5/11 seconds for 1 to 4 chefs; patience x1.25/1/0.92/0.88.
- Stars at 30, 60 and 90 percent of par, a hidden fourth at 130. A walkout costs 10; tips 40 percent of the dish value x patience left x a combo up to x4. The last 30 seconds pay double tips with guests 0.7x apart.
- A patty cooks in 7 seconds, then 5 quiet, 5 beeping and 3 fast before it burns. Chop 2 seconds, wash 1.5.
- Gold = level gold x min(score / par, 1.5); every empty seat out of 4 adds 25 percent for everyone (solo gets +75), so bringing friends never cuts your pay.
- 4 worlds of 8 levels opening at 0/16/36/56 stars; 12 upgrades of 3 tiers.

## Money

VIP and x2 gold passes and gold packs; nothing random is sold, so no paid random item rules apply. Anything that decides a versus match must also be buyable with earned gold.

## Versus

Keep it a side mode: few players of the big console cooking games played versus much, and versus-first cooking games on Roblox lost most of their players. Feed both kitchens one seeded order list on the same server clock.

## Tests that pay off

A headless simulator that reads the same Config the game reads, run for many seeds; the pure rule modules run in plain Luau (P-04); a read-only review pass on every batch of changes; then a numbered Studio checklist the owner plays, one letter per fix, that names the exact place file to open.

## Traps

- Splitting rewards by crew size punishes bringing friends.
- Maps that look fine are unplayable: run a checker over every generated map.
- Pans that move between stations need to remember what is in them; simpler: pans belong to the stove.
- Put the extinguisher at least 3 tiles from the heat; corner tiles are dead.
- A persistent restaurant, offline income and helper bots were designed for this genre but not built or tested: treat them as unproven.

## Limits

- Numbers here are one tested build's choices from 2026, not Roblox rules: re-check them with a simulator against your own Config before relying on them, and re-check every policy line against the linked docs.

## Review checklist

- [ ] Client prediction uses the same pure rules as the server.
- [ ] Every generated level passes the map checker.
- [ ] Rewards never drop when a friend joins.

## Sources

- Developer products, Roblox Creator Docs: https://create.roblox.com/docs/production/monetization/developer-products
- Passes, Roblox Creator Docs: https://create.roblox.com/docs/production/monetization/passes
- Client-server runtime, Roblox Creator Docs: https://create.roblox.com/docs/projects/client-server

Back to [the index](_40-genres-moc.md).
