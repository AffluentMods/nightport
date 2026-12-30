---
id: P-04
type: pattern-card
domain: testing
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'Keep rules (prices, damage, rounds, rewards) in pure ModuleScripts and test them in plain Luau before Studio ever runs.'
when_to_use: 'Adding or changing any rule with numbers or states: economy, combat, rounds, rewards, cooldowns.'
studio_verified: no
tags:
  - pattern/roblox
---

# P-04 Test the rules in plain Luau

**Pattern.** Rules live in ModuleScripts that take values in and return values out, with no services, no Instances and no waiting. Each has a tests/\*.test.luau file that runs in plain Luau in the CI gate, so a wrong number fails before a playtest.

## Code

A rule module, `src/shared/Damage.luau`, and its test, `tests/damage.test.luau` (this block runs in the check):

```luau run
--!strict
local Damage = {}

export type Hit = { base: number, crit: boolean, armor: number }

function Damage.amount(hit: Hit): number
	local raw = hit.base * (if hit.crit then 1.5 else 1)
	-- Armor takes a percent off, never more than 80 percent, and a hit always does at least 1.
	local reduced = raw * (1 - math.clamp(hit.armor, 0, 0.8))
	return math.max(1, math.floor(reduced + 0.5))
end

-- tests/damage.test.luau
local function check(name: string, got: number, want: number)
	assert(got == want, `{name}: got {got}, want {want}`)
end
check("plain", Damage.amount({ base = 10, crit = false, armor = 0 }), 10)
check("crit", Damage.amount({ base = 10, crit = true, armor = 0 }), 15)
check("armor capped", Damage.amount({ base = 10, crit = false, armor = 5 }), 2)
check("never zero", Damage.amount({ base = 1, crit = false, armor = 0.8 }), 1)
print("damage ok")
```

Running it: `luau tests/damage.test.luau` with the test requiring the module by path (Luau's own `require("../src/shared/Damage")`), or Lune for tests that need its standard library. The test the owner sees is the CI gate: lint, format, type-check and these tests (R-13.02).

## Traps

- A rule that reads game:GetService inside cannot run in plain Luau: pass the values in instead.
- Testing only the happy path. Test the edges: zero, the cap, an empty list, the largest level.
- Random rules need a seed: take a Random object as an argument so the test can pass Random.new(1).

## Limits

- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Every rule module has a test file, and the CI gate runs it.
- [ ] Tests cover the edges, not only one normal value.

## Sources

- Luau, the language reference: https://luau.org/
- Lune, a standalone Luau runtime: https://lune-org.github.io/docs

Back to [the index](_20-patterns-moc.md).
