---
id: P-06
type: pattern-card
domain: economy
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'Prices and rewards come from one pure module with a growth curve, and its tests state the time to the next goal.'
when_to_use: 'Setting upgrade prices, rewards per action, rebirth costs, or checking whether progression is too fast or too slow.'
studio_verified: no
tags:
  - pattern/roblox
---

# P-06 The economy as one tested curve

**Pattern.** Every price and reward is a function of level in one pure module. Its tests assert the minutes a player needs to afford the next upgrade at a few levels, so a balance change that breaks pacing fails the build.

## Code

This block runs in the check:

```luau run
--!strict
local Economy = {}

-- Upgrade price grows geometrically; income per second grows linearly with level.
Economy.BASE_PRICE = 50
Economy.GROWTH = 1.2
Economy.INCOME_PER_LEVEL = 2

function Economy.price(level: number): number
	return math.floor(Economy.BASE_PRICE * Economy.GROWTH ^ (level - 1) + 0.5)
end

function Economy.incomePerSecond(level: number): number
	return Economy.INCOME_PER_LEVEL * level
end

-- Minutes of play to afford the next upgrade from zero at a level.
function Economy.minutesToNext(level: number): number
	return Economy.price(level + 1) / Economy.incomePerSecond(level) / 60
end

-- Pacing tests: the first upgrade within a minute, level 30 slower than level 10, never past an hour.
local early = Economy.minutesToNext(1)
local mid = Economy.minutesToNext(10)
local late = Economy.minutesToNext(30)
assert(early < 1, `first upgrade within a minute, got {early}`)
assert(late > mid, "the late game slows down")
assert(late < 60, `level 30 under an hour, got {late}`)
print(string.format("minutes to next: L1 %.2f, L10 %.2f, L30 %.2f", early, mid, late))
```

## Traps

- Prices typed into each shop button drift apart: every number comes from the module.
- A geometric price with linear income eventually takes days per level: check the late levels, not only the first ten.
- Rewards for Robux items set in code. Real Robux prices live on the product (R-09 chapter); this module only holds in-game currency.

## Limits

- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] All in-game prices and rewards read from one module.
- [ ] Tests state minutes to the next goal at an early, a middle and a late level.

## Sources

- Monetization and economy design, Roblox Creator Docs: https://create.roblox.com/docs/production/monetization

Back to [the index](_20-patterns-moc.md).
