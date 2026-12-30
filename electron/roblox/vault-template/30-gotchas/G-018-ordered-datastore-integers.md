---
id: G-018
type: gotcha-card
domain: data
status: draft
last_verified: 2026-12-13
review_cycle_days: 90
description: 'OrderedDataStore values are integers: store times and decimals as fixed-point whole numbers.'
when_to_use: 'Leaderboards with times, ratios or decimals.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-018 OrderedDataStore stores integers

**Gotcha.** OrderedDataStore values must be integers; decimals are not supported by the API reference.

## Do this instead

Store fixed-point numbers: tenths or hundredths as whole numbers (P-19).

```luau
--!strict
local bestTime = 12.34
local stored = math.floor(bestTime * 100 + 0.5)
print(stored, stored / 100)
```

## Traps

- Sorting race times ascending: pass ascending = true to GetSortedAsync.

## Limits

- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Every ordered value is math.floor-ed before writing.

## Sources

- OrderedDataStore, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/OrderedDataStore

Back to [the index](_30-gotchas-moc.md).
