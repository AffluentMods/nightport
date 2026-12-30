---
id: G-009
type: gotcha-card
domain: animation
status: draft
last_verified: 2026-12-13
review_cycle_days: 90
description: 'R15 joints are AnimationConstraints now: write Transform, never C0 or C1.'
when_to_use: 'Head look, aiming, procedural poses, ragdolls.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-009 Do not edit Motor6D C0 and C1 on new avatars

**Gotcha.** With the avatar joint upgrade (on by default for new experiences), R15 joints are AnimationConstraints; C0, C1, Part0 and Part1 are read-only aliases and IsA("Motor6D") is false.

## Do this instead

Find joints with FindFirstChildWhichIsA("AnimationConstraint") and write procedural poses to Transform in PreSimulation.

```luau
--!strict
local RunService = game:GetService("RunService")
local function lookAt(character: Model, angle: number)
	local head = character:FindFirstChild("Head")
	local neck = head and head:FindFirstChildWhichIsA("AnimationConstraint")
	if not neck then
		return
	end
	RunService.PreSimulation:Connect(function()
		neck.Transform = CFrame.Angles(0, angle, 0) * neck.Transform
	end)
end
return lookAt
```

## Traps

- Code that searches for Motor6D finds nothing on upgraded rigs and silently does nothing.

## Limits

- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] No writes to C0, C1 or RigAttachment CFrames on R15 rigs.

## Sources

- AnimationConstraint, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/AnimationConstraint

Back to [the index](_30-gotchas-moc.md).
