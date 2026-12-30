---
id: B-06
type: blueprint-card
domain: genre
status: active
last_verified: 2026-12-13
review_cycle_days: 90
description: 'Catch a creature in a dangerous zone, carry it home slowed, bank it for income; theft only by interception, never from bases.'
when_to_use: 'Building a steal or carry game: grab something valuable, run it home, others try to take it on the way.'
tags:
  - genre/roblox
---

# B-06 Steal a thing: catch, carry, bank, intercept

**Blueprint.** Players leave a safe town for zones, catch a creature, and carry it home while a zone guardian chases them and other players can knock it loose. Banked creatures earn per second in the player's yard. Theft happens only on the road: never from a base, never offline, and the town is safe both ways.

## First minute

A welcome card gives a first creature already earning and some currency, with one tip. Spawn at your own yard gate facing the zones; the first zone's chase is tuned so a new player escapes if they keep running.

## Systems

Server services: creature (catch, carry, drop, bank), plot (yards, hatching, merge and sell, index), the zone guardian, combat (a bat Tool, a snare), economy, events, shop, rewards, leaderboards, data, movement (the only writer of speed), policy, funnel analytics. Shared catch rules used by client and server; feature flags; the map built in code.

## One tested build's numbers

- 7 players and 7 yards a server; a yard holds 6 slots, +1 per level up to 13.
- Carrying slows you 15 to about 67 percent by size. Size roll: 95 percent normal, 4.5 chunky, 0.5 colossal.
- Hatch times from 10 seconds (common) to 6 hours (secret). Income about x30 per zone and x1.6 per rarity step.
- A loose drop can be grabbed for 10 seconds; the dropper is locked out for 1.5. Knock immunity 2.5 seconds stops juggling. A snare arms in 1 second.
- A 4-minute night with a x3 income minute at the end. The deepest round trip fits in under 40 percent of a night. A free player's full climb takes 10 to 12 hours.

## Money

Sell luck, income, time and theft power, never safety. x2 currency, x2 speed, VIP without luck; a starter pack once; currency packs; luck items with odds shown before purchase and hidden on the server for restricted players (fail closed). A randomized summoning item is simpler to remove than to make compliant.

## Retention

Offline income with a welcome-back card, an index whose rewards are sized in minutes of your own progress, streaks, playtime chests, night modifiers, a golden creature every 15 minutes, boards for richest and top thieves, an onboarding funnel in AnalyticsService.

## Tests that pay off

A headless simulator that reads the same Config the game reads, run for many seeds; the pure rule modules run in plain Luau (P-04); a read-only review pass on every batch of changes; then a numbered Studio checklist the owner plays, one letter per fix, that names the exact place file to open.

## Traps

- Fixed currency packs lose value as income grows tens of times per zone: scale rewards and packs with income.
- Index rewards that pay the top tier thousands of times a common break the economy: size them in minutes of progress.
- Speed earned from catching (not banking) lets catch-and-release farms grind: reward only a real bank.
- A repeatable cheap speed product can compound to the top tier's value: cap or price repeat buys.
- Too many chase pop-ups: one short RUN! banner is enough.
- Characters that read as a famous mascot in blind tests are an IP risk: redesign them.

## Limits

- Numbers here are one tested build's choices from 2026, not Roblox rules: re-check them with a simulator against your own Config before relying on them, and re-check every policy line against the linked docs.

## Review checklist

- [ ] No theft from bases or while offline.
- [ ] Rewards and packs scale with income.
- [ ] Luck items are gated on the server for restricted players.

## Sources

- Paid random items policy, Roblox Creator Docs: https://create.roblox.com/docs/production/monetization/paid-random-items
- PolicyService, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/PolicyService
- AnalyticsService funnels, Roblox Creator Docs: https://create.roblox.com/docs/production/analytics/funnel-events

Back to [the index](_40-genres-moc.md).
