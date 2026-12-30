---
id: G-005
type: gotcha-card
domain: physics
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'Use LinearVelocity, AlignPosition and other constraints, not BodyVelocity or BodyGyro.'
when_to_use: 'Knockback, flying, vehicles, moving platforms.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-005 BodyVelocity and friends are deprecated

**Gotcha.** BodyVelocity, BodyGyro, BodyPosition and BodyForce are deprecated legacy movers.

## Do this instead

Use constraint-based movers: LinearVelocity, AngularVelocity, AlignPosition, AlignOrientation, VectorForce, each with an Attachment.

```luau
--!strict
local function push(part: BasePart, velocity: Vector3)
	local attachment = Instance.new("Attachment")
	attachment.Parent = part
	local mover = Instance.new("LinearVelocity")
	mover.Attachment0 = attachment
	mover.VectorVelocity = velocity
	mover.MaxForce = math.huge
	mover.Parent = part
end
return push
```

## Traps

- Forgetting the Attachment: the constraint does nothing.

## Limits

- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] No Body\* movers in new code.

## Sources

- Mover constraints, Roblox Creator Docs: https://create.roblox.com/docs/physics/mover-constraints

Back to [the index](_30-gotchas-moc.md).
