---
id: P-21
type: pattern-card
domain: patterns
status: draft
studio_verified: no
last_verified: 2026-12-19
review_cycle_days: 180
description: 'Client-side game feel pattern: micro camera shake, FOV punch, brief hitstop, 4x4 flipbook burst, and pitch-randomized SFX.'
when_to_use: 'Polishing combat hits, crate opens, egg hatches, boss slams, or pickups in any Tier 2 or Tier 3 game.'
tags:
  - playbook/roblox
  - patterns/luau
  - vfx
---

# P-21 Juice, VFX flipbooks, and hitstop

**Pattern.** Run all visual/audio juice strictly on the client so server heartbeat never stalls. Pair every meaningful action with 3 synchronized channels: **motion** (camera kick or UI spring), **visual** (4x4 `ParticleEmitter` flipbook `Emit(n)`), and **sound** (pitch-varied `PlaybackSpeed` in `0.92..1.08`).

## Implementation notes (`--!strict`)

```luau
--!strict
local TweenService = game:GetService("TweenService")

local rng = Random.new()

local function punchFov(camera: Camera, delta: number, duration: number)
	local base = camera.FieldOfView
	camera.FieldOfView = math.clamp(base + delta, 50, 95)
	TweenService:Create(
		camera,
		TweenInfo.new(duration, Enum.EasingStyle.Quad, Enum.EasingDirection.Out),
		{ FieldOfView = base }
	):Play()
end

local function playVariedSound(template: Sound, parent: Instance)
	local s = template:Clone()
	s.PlaybackSpeed = rng:NextNumber(0.92, 1.08)
	s.Parent = parent
	s:Play()
	s.Ended:Once(function()
		s:Destroy()
	end)
end

return { punchFov = punchFov, playVariedSound = playVariedSound }
```

- **Flipbooks:** Configure `ParticleEmitter.FlipbookLayout = Enum.ParticleFlipbookLayout.Grid4x4`, `FlipbookMode = Enum.ParticleFlipbookMode.OneShot` for bursts (explosions, loot pops) and `Loop` for sustained fire/magic. Always trigger bursts with `emitter:Emit(count)` rather than toggling `.Enabled`.
- **Hitstop:** Freeze only the attacker/target animation track speed (`track:AdjustSpeed(0)`) for `0.04` to `0.07` seconds on heavy hits, then restore `AdjustSpeed(1)`. Never pause `RunService` or block server threads.

## Traps

- Spawning unpooled `Part` + `ParticleEmitter` instances on the server and never destroying them, leaking memory until mobile crashes (`R-08.01`).
- Stacking additive camera shakes without clamping offset, flipping the camera upside down on rapid hits.

## Limits

- Respect a user setting for reduced screen shake; keep default trauma subtle (`<= 0.4` studs) so UI stays readable.
- Not yet run in Roblox Studio (`studio_verified: no`): static/doc-checked only; test in an isolated throwaway place first.

## Review checklist

- [ ] VFX emission and camera kick run on the client only.
- [ ] Every cloned `Sound` or transient VFX attachment is destroyed on `.Ended` or via `task.delay`.
- [ ] Sound pitch varies slightly so rapid pickups never sound robotic.

## Sources

- Roblox Creator Hub, TweenService: https://create.roblox.com/docs/reference/engine/classes/TweenService

Back to [the index](_20-patterns-moc.md).
