---
id: G-015
type: gotcha-card
domain: physics
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'Confirm hits with server-side queries and a debounce, not Touched alone.'
when_to_use: 'Weapons, hazards, pickups, kill bricks in competitive games.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-015 Touched is not a hit detector

**Gotcha.** Touched fires on the client that owns the part, misses fast movers and fires many times per contact; exploiters can fake it on owned parts.

## Do this instead

For hits use server-side raycasts or GetPartsInPart / GetPartBoundsInBox with OverlapParams; debounce per target.

```luau
--!strict
local params = OverlapParams.new()
params.FilterType = Enum.RaycastFilterType.Include
local function hitsIn(zone: BasePart, characters: { Instance }): { BasePart }
	params.FilterDescendantsInstances = characters
	return workspace:GetPartsInPart(zone, params)
end
return hitsIn
```

## Traps

- Damage from Touched with no debounce hits 30 times a second.

## Limits

- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Damage and pickups are confirmed on the server with a query and a debounce.

## Sources

- WorldRoot spatial queries, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/WorldRoot

Back to [the index](_30-gotchas-moc.md).
