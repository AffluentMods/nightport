---
id: G-046
type: gotcha-card
domain: data
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'Numbers are exact to 2^53 only: use log10 for giant economies and boards.'
when_to_use: 'Idle, simulator and tycoon economies with huge numbers.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-046 Big numbers break quietly

**Gotcha.** Luau numbers are exact only up to 2^53; IntValue overflows past 64-bit integers; OrderedDataStore only stores integers.

## Do this instead

Keep huge economies in a mantissa and exponent or in log10, store leaderboard values as floor(log10(v) x 1e6) when they pass 2^53, and format with suffixes for display.

```luau
--!strict
local function boardValue(v: number): number
	return math.floor(math.log10(math.max(v, 1)) * 1e6)
end
print(boardValue(1e30))
```

## Traps

- Prices that double for 60 levels pass 2^53 sooner than expected.

## Limits

- Field lesson from 2026 game builds; confirm in Studio before relying on it.
- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] The economy simulator checks the largest value reached.

## Sources

- OrderedDataStore, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/OrderedDataStore

Back to [the index](_30-gotchas-moc.md).
