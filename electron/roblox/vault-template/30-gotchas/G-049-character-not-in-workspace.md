---
id: G-049
type: gotcha-card
domain: scripting
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'Wait for the character to be in Workspace before touching its humanoid.'
when_to_use: 'Any character setup code.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-049 The character is not ready when CharacterAdded fires

**Gotcha.** Touching the humanoid before the character is in Workspace can loop respawns or error.

## Do this instead

Wait until character:IsDescendantOf(workspace), then find the Humanoid with a timeout.

```luau
--!strict
local function ready(character: Model): Humanoid?
	while not character:IsDescendantOf(workspace) do
		character.AncestryChanged:Wait()
	end
	return character:WaitForChild("Humanoid", 10) :: Humanoid?
end
return ready
```

## Traps

- With streaming on, parts of the character arrive later still (P-15).

## Limits

- Field lesson from 2026 game builds; confirm in Studio before relying on it.
- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Character setup waits for Workspace.

## Sources

- Player.CharacterAdded, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/Player

Back to [the index](_30-gotchas-moc.md).
