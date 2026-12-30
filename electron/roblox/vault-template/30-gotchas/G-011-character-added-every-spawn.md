---
id: G-011
type: gotcha-card
domain: scripting
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'Set up per-character state on every CharacterAdded; keep lasting state on the Player.'
when_to_use: 'Health bars, tools, character effects, death handling.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-011 CharacterAdded fires on every respawn

**Gotcha.** A character is a new model every respawn; connections to the old one are dead and per-character state is lost.

## Do this instead

Set up per-character things in CharacterAdded each time, and keep lasting state on the Player or in data, not on the character.

```luau
--!strict
local Players = game:GetService("Players")
Players.PlayerAdded:Connect(function(player: Player)
	player.CharacterAdded:Connect(function(character: Model)
		local humanoid = character:WaitForChild("Humanoid", 10) :: Humanoid?
		if humanoid then
			humanoid.Died:Once(function()
				print("died", player.UserId)
			end)
		end
	end)
end)
```

## Traps

- Storing a reference to the first character and using it after a respawn.

## Limits

- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Per-character setup runs on every CharacterAdded.

## Sources

- Player.CharacterAdded, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/Player

Back to [the index](_30-gotchas-moc.md).
