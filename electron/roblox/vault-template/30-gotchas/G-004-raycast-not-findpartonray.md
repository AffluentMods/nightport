---
id: G-004
type: gotcha-card
domain: physics
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'Use workspace:Raycast with RaycastParams instead of the deprecated FindPartOnRay.'
when_to_use: 'Line of sight, hit detection, ground checks.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-004 FindPartOnRay is deprecated

**Gotcha.** FindPartOnRay and its variants are deprecated.

## Do this instead

Use workspace:Raycast with RaycastParams; check the result for nil.

```luau
--!strict
local params = RaycastParams.new()
params.FilterType = Enum.RaycastFilterType.Exclude
params.FilterDescendantsInstances = {}
local hit = workspace:Raycast(Vector3.new(0, 50, 0), Vector3.new(0, -100, 0), params)
if hit then
	print(hit.Instance, hit.Position)
end
```

## Traps

- The direction vector is the full length of the ray, not a unit vector.
- A miss returns nil.

## Limits

- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] No FindPartOnRay in the code.

## Sources

- WorldRoot:Raycast, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/WorldRoot

Back to [the index](_30-gotchas-moc.md).
