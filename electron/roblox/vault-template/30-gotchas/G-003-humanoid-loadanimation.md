---
id: G-003
type: gotcha-card
domain: animation
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'Load animations through the Animator, never Humanoid:LoadAnimation.'
when_to_use: 'Playing any character or NPC animation.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-003 Humanoid:LoadAnimation is deprecated

**Gotcha.** Humanoid:LoadAnimation is deprecated; animations replicate properly only through the Animator.

## Do this instead

Load through the Animator under the Humanoid (or AnimationController).

```luau
--!strict
local function play(humanoid: Humanoid, animation: Animation): AnimationTrack?
	local animator = humanoid:FindFirstChildOfClass("Animator")
	if not animator then
		return nil
	end
	local track = animator:LoadAnimation(animation)
	track:Play()
	return track
end
return play
```

## Traps

- Loading the same animation every time it plays: load once, keep the track.

## Limits

- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Every LoadAnimation goes through an Animator.

## Sources

- Animator, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/Animator

Back to [the index](_30-gotchas-moc.md).
