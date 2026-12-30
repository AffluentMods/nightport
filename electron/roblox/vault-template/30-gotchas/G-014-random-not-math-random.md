---
id: G-014
type: gotcha-card
domain: scripting
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'Use a Random object per system, seeded in tests; roll loot only on the server.'
when_to_use: 'Loot, crits, spawns, eggs, procedural maps.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-014 Use Random objects for anything that must be fair or tested

**Gotcha.** math.random shares one global state; tests cannot reproduce it and one system's calls change another's results.

## Do this instead

Give each system its own Random.new(), and pass a seeded one in tests.

```luau
--!strict
local rng = Random.new()
local roll = rng:NextInteger(1, 100)
local tested = Random.new(42)
print(roll, tested:NextNumber())
```

## Traps

- Rolling loot on the client: the server rolls, always.

## Limits

- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Loot and gameplay randomness use Random objects on the server.

## Sources

- Random, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/datatypes/Random

Back to [the index](_30-gotchas-moc.md).
