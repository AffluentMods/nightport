---
id: B-02
type: blueprint-card
domain: genre
status: active
last_verified: 2026-12-13
review_cycle_days: 90
description: 'Free rolls, a rarity ladder, deterministic merges, a server boss and rebirth, with the odds, pity and luck math worked out.'
when_to_use: 'Building an RNG or collection simulator: pets, weapons, auras, units rolled and merged.'
tags:
  - genre/roblox
---

# B-02 Roll, merge, boss: the RNG collection loop

**Blueprint.** Players roll for free every second or two, merge duplicates into stronger ones, equip the best, fight a server boss together, and rebirth for a permanent bonus. One odds table drives both the roll and the odds board, luck only touches the rare tiers, and pity is never for sale.

## The loop

A free roll every 1.5 seconds (AUTO is free too), merge three of a kind into one of the next level, 8 equip slots with the first 4 following you, a server boss every few minutes, rebirth for +50 percent that resets coins only.

## Tiers (one tested build's choices)

| Tier      | 1 in N    | Power  |
| --------- | --------- | ------ |
| Uncommon  | 4         | 3      |
| Rare      | 25        | 12     |
| Epic      | 200       | 60     |
| Legendary | 2,500     | 400    |
| Mythic    | 40,000    | 4,000  |
| Secret    | 1,000,000 | 60,000 |

About 20 species at launch, spread 4/4/3/3/3/2/1 from common to secret. Free-player targets: first Rare about 1 minute, Epic about 5, Legendary 30 to 45, Mythic 1.5 to 2.5 hours, Secret 4 to 6 hours.

## Odds, luck and pity

- One `Odds` table both samples the roll and draws the odds board, so they can never disagree.
- Luck multiplies only Epic and rarer, rolling rarest first. Total luck = min(1000, ladder x boost x event x server). Boosts never stack with each other; a server luck boost extends instead of stacking.
- Pity: a Legendary or better guaranteed within 2,000 rolls. Never sold.
- Mutations (gold, shadow, galaxy) roll separately; luck never touches them.
- Display odds with 5 significant digits, rounded down; the largest row is 100 minus the others, so the board sums to exactly 100 (P-11).

## Merge, bag, offline

Merging is deterministic (no fail chance), levels 1 to 5, x3.5 power per level, keeps the best mutation, never sold for Robux. Bag 50, +25 per upgrade, max 300, with a 20-slot overflow box. Offline earnings at 50 percent, capped at 8 hours. Followers are built on each client within 150 studs; the server only sets an attribute.

## The boss

HP = 45 x the sum over players of min(their DPS, 3 x the median DPS), so one whale cannot trivialize it. It leaves after 90 seconds. Everyone with at least 1 percent of the damage gets rewards; its drop uses fixed, shown odds.

## Prices in coins

Luck rung 2,000 x 8^(r-1); roll speed 1,000 x 6^(r-1); damage 5,000 x 7^(r-1); rebirth 1,000,000 x 10^(n-1). Roll speed rungs 1.5/1.3/1.1/0.9/0.75/0.6 seconds; the server ignores requests more than 50 ms early.

## Content cadence

Two or three new species a week, a new boss every two weeks, a new world every three to four weeks.

## Tests that pay off

A headless simulator that reads the same Config the game reads, run for many seeds; the pure rule modules run in plain Luau (P-04); a read-only review pass on every batch of changes; then a numbered Studio checklist the owner plays, one letter per fix, that names the exact place file to open.

## Traps

- Two odds tables (one for the board, one for the roll) drift apart and the board lies: a policy problem, not just a bug.
- Luck that also boosts commons makes every roll feel the same.
- Merges with a fail chance or last-hit drops are banned as gambling-like.
- Selling the roll currency, or luck inside a bundle, makes the whole item a paid random item (R-03 chapter, P-11).
- Pity for sale is a paid random item and erodes trust.

## Limits

- Numbers here are one tested build's choices from 2026, not Roblox rules: re-check them with a simulator against your own Config before relying on them, and re-check every policy line against the linked docs.

## Review checklist

- [ ] One odds table drives roll and board, with a test that the board sums to 100.
- [ ] Pity exists and is not sold.
- [ ] The boss HP formula caps any one player's share.
- [ ] A simulator confirms the free-player time targets.

## Sources

- Paid random items policy, Roblox Creator Docs: https://create.roblox.com/docs/production/monetization/paid-random-items
- PolicyService, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/PolicyService

Back to [the index](_40-genres-moc.md).
