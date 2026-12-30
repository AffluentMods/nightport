---
id: G-020
type: gotcha-card
domain: security
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'NaN slips past range checks: test n ~= n and infinity first.'
when_to_use: 'Validating any number from a client.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-020 NaN passes range checks

**Gotcha.** NaN fails every comparison, so "if x < 0 or x > 100 then reject" lets NaN through, and it then poisons positions and currency.

## Do this instead

Reject n ~= n and infinities before the range check (P-12).

```luau
--!strict
local function finite(n: number): boolean
	return n == n and n ~= math.huge and n ~= -math.huge
end
print(finite(0 / 0), finite(5))
```

## Traps

- A NaN in saved data spreads to every value computed from it.

## Limits

- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Every numeric remote argument is checked for NaN and infinity.

## Sources

- Client-server boundary security, Roblox Creator Docs: https://create.roblox.com/docs/scripting/security/client-server-boundary

Back to [the index](_30-gotchas-moc.md).
