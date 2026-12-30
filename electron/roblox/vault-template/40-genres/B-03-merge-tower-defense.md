---
id: B-03
type: blueprint-card
domain: genre
status: active
last_verified: 2026-12-13
review_cycle_days: 90
description: 'Roll units onto a small board, merge pairs to level up, survive waves with bosses that attack the board; bots fill seats.'
when_to_use: 'Building a tower defense where units are rolled and merged rather than placed and upgraded.'
tags:
  - genre/roblox
---

# B-03 Merge tower defense (co-op and duel)

**Blueprint.** Each player has a small board beside a shared path. Kills pay a spending currency; a roll drops a random unit from your chosen deck onto the board; two identical units merge into one stronger one of a random type. Rolls get pricier while merges cost tempo, so boards stall right as the first boss arrives.

## First minute

ROLL is the biggest button. First roll within 5 seconds, first merge by wave 3. A real run adds extra starting currency so the board fills fast. New players get one free box, then a short optional tutorial with a unit as its prize.

## Systems

- A pure run engine (a port of the balance simulator) wrapped by a server run module that steps it (double speed is two ticks) and checks every action against where the player stands.
- Rooms with pads, a host and ready-up; each run on a reserved server (P-14) with a fallback to the lobby; duels.
- Meta: boxes, unit classes, streaks, quests; odds with tiers, luck and pity; session-locked data (P-07); receipts (P-09); policy (P-11).
- Every number in one Config.

## One tested build's numbers

- Board 15 cells, 1 to 4 players, deck of 5. Start 100 currency; the n-th roll costs 10 x n; currency per kill 10, +10 every 10 waves, capped at 60. Base has 3 lives.
- 60 waves, 10 enemies each, one every 0.8 seconds; HP +10 percent a wave; room HP x(1 + 0.6 x (players - 1)); a miniboss every 5 waves, a boss every 10 with 40x HP.
- Every boss attacks the board, not only the base; some jam units that a player must walk over to fix: bosses that need you.
- A fresh deck ends near wave 31 (about 11 minutes); a mid deck lasts about 15; nobody clears all 60. Two runs make a target session of 13 to 18 minutes.
- Boxes at 600/3,000/12,000 coins with 8/15/25 percent new-unit chance; a Legendary within 600 cards; a 14-step luck ladder.
- Duels: a bot steps in after 8 seconds; trophies +30/-15 against a player, +15/-8 against a bot; 7 leagues.

## Money

Passes for VIP, x2 coins, x2 XP and x2 speed; coin packs. Boxes become paid random items once coins can be bought or doubled with Robux: show full odds, hide packs from restricted players on the server, and answer yes on the questionnaire. Never sell boxes, cards, rolls or luck for Robux.

## Retention

7-day streak, 3 daily quests with a chest, a weekly box and board, a perk every 5th wave, a pinata, NEXT WAVE to skip waiting, co-op bots whose decks match the host's level, duel bots mirroring your deck, a lobby to show the collection.

## Tests that pay off

A headless simulator that reads the same Config the game reads, run for many seeds; the pure rule modules run in plain Luau (P-04); a read-only review pass on every batch of changes; then a numbered Studio checklist the owner plays, one letter per fix, that names the exact place file to open.

## Traps

- A minimum wave time silently pushed the first boss past 3 minutes: give players NEXT WAVE.
- A carried unit counted as an extra tower: check board limits on every action, server side.
- Coin receipts arrived before the profile loaded: NotProcessedYet until data is ready (P-09).
- Bot duels became a farm when a quick loss still paid: set a minimum wave before any reward.
- Boxes gave most units in one run: add tiers and rare new units, and simulate the collection pace.
- About 180 UI objects per unit face hurt phones: offer a low-detail mode.

## Limits

- Numbers here are one tested build's choices from 2026, not Roblox rules: re-check them with a simulator against your own Config before relying on them, and re-check every policy line against the linked docs.

## Review checklist

- [ ] The run engine is pure and checked against the simulator's expected output.
- [ ] Bots fill empty seats in co-op and duel.
- [ ] Boxes are treated as paid random items if coins touch Robux.

## Sources

- Paid random items policy, Roblox Creator Docs: https://create.roblox.com/docs/production/monetization/paid-random-items
- PolicyService, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/PolicyService
- Teleport between places, Roblox Creator Docs: https://create.roblox.com/docs/projects/teleport

Back to [the index](_40-genres-moc.md).
